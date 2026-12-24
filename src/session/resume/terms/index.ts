import { randomBytes } from 'node:crypto'

import { MemoryLimitStore } from '../../../guard/memory/index.ts'
import type { Role } from '../../../protocol/role/index.ts'
import type { Session } from '../../client/index.ts'
import type { SessionStore, StoredSession } from '../../store/index.ts'
import { ResumeCarrier } from '../carrier/index.ts'
import { ResumeCrowds } from '../crowds/index.ts'
import { ResumeExpiry } from '../expiry/index.ts'
import type { ResumeLimits } from '../limits/index.ts'
import { ResumeLog } from '../log/index.ts'
import { RecordCodec, type SessionRecord } from '../record/index.ts'
import type { ResumeOptions } from '../options/index.ts'

/**
 * Sessions of one protocol that survive a dropped connection
 * @class
 */
export class ResumeTerms {
  /**
   * Milliseconds a dropped session waits by default
   */
  public static readonly defaultTimeout: number = 30_000

  /**
   * Dropped sessions waiting at once by default
   */
  public static readonly defaultMaxDropped: number = 10_000

  /**
   * Window lookups are counted over in ms
   */
  private static readonly lookupWindow: number = 10_000

  /**
   * What a token looks like
   */
  private static readonly format: RegExp =
    /^(?:(?:0|[1-9]\d{0,4})\.)?[\w-]{22}$/

  /**
   * Which end this is
   */
  public readonly role: Role

  /**
   * How much each session keeps
   */
  public readonly limits: ResumeLimits

  /**
   * Most dropped sessions waiting at once
   */
  private readonly maxDropped: number

  /**
   * Every session by its token
   */
  private readonly carriers: Map<string, ResumeCarrier>

  /**
   * How long a dropped session waits in ms
   */
  private readonly timeout: number

  /**
   * Tokens from other shards by the ones that replaced them
   */
  private readonly aliases: Map<string, string>

  /**
   * Packs sessions for the store
   */
  private readonly codec: RecordCodec

  /**
   * Dropped sessions on the clock
   */
  private readonly expiry: ResumeExpiry

  /**
   * Dropped sessions by address, or null without a limit
   */
  private readonly crowds: ResumeCrowds | null

  /**
   * Lookups one address gets, or null
   */
  private readonly maxLookups: number | null

  /**
   * Counts the lookups of each address
   */
  private readonly lookups: MemoryLimitStore

  /**
   * Servers running on this protocol
   */
  private servers: number

  /**
   * Holds sessions between two servers, or null
   */
  private store: SessionStore | null

  /**
   * Whether sessions are on their way out
   */
  private halting: boolean

  /**
   * Whether the last of them has stopped
   */
  private stopped: boolean

  /**
   * @param role which end this is
   * @param limits how much each session keeps
   * @param options checked options
   */
  private constructor(
    role: Role,
    limits: ResumeLimits,
    options: ResumeOptions,
  ) {
    const timeout = options.timeout ?? ResumeTerms.defaultTimeout
    const crowd = options.maxDroppedPerAddress
    this.role = role
    this.limits = limits
    this.maxDropped = options.maxDropped ?? ResumeTerms.defaultMaxDropped
    this.carriers = new Map<string, ResumeCarrier>()
    this.timeout = timeout
    this.aliases = new Map<string, string>()
    this.codec = new RecordCodec()
    this.expiry = new ResumeExpiry(timeout)
    this.crowds = crowd === undefined ? null : new ResumeCrowds(crowd)
    this.maxLookups = options.maxLookupsPerAddress ?? null
    this.lookups = new MemoryLimitStore()
    this.store = null
    this.halting = false
    this.servers = 0
    this.stopped = false
  }

  /**
   * Checks the options and fills in defaults
   * @param role which end this is
   * @param options how long and how much to keep
   */
  public static of(role: Role, options: ResumeOptions): ResumeTerms {
    const reason = ResumeTerms.refusal(options)
    if (reason !== null) throw new Error(reason)

    return new ResumeTerms(role, ResumeLog.limits(options), options)
  }

  /**
   * How many sessions could come back
   */
  public get size(): number {
    return this.carriers.size
  }

  /**
   * How many are dropped right now
   */
  public get dropped(): number {
    return this.expiry.size
  }

  /**
   * Makes a session resumable
   * @param session session that opened
   */
  public open(session: Session): ResumeCarrier {
    return this.list(this.token(session), session)
  }

  /**
   * Starts on a session from an earlier server
   * @param session session on the new connection
   * @param token what the client came with
   */
  public adopt(session: Session, token: string): ResumeCarrier {
    const shard = session.internals.handoff?.shard ?? null
    if (ResumeTerms.shardOf(token) === shard) return this.list(token, session)

    const carrier = this.list(this.token(session), session)
    this.aliases.set(token, carrier.token)
    this.aliases.set(carrier.token, token)
    this.carriers.set(token, carrier)
    return carrier
  }

  /**
   * Every session there is
   */
  public all(): Iterable<ResumeCarrier> {
    return new Set<ResumeCarrier>(this.carriers.values())
  }

  /**
   * Whether sessions are on their way out
   */
  public get isHalting(): boolean {
    return this.halting
  }

  /**
   * Whether sessions can move between servers
   */
  public get keeps(): boolean {
    return this.store !== null
  }

  /**
   * Turns away new connections from here on
   */
  public halt(): void {
    if (this.servers > 1) throw new Error('Protocol has several servers')

    this.halting = true
  }

  /**
   * Packs a session for the store
   * @param carrier the session
   * @param data what the app kept, as JSON
   */
  public pack(carrier: ResumeCarrier, data: string): StoredSession {
    return {
      key: RecordCodec.keyOf(carrier.token),
      bytes: this.codec.encode(carrier.save(data)),
    }
  }

  /**
   * Hands sessions to the store
   * @param sessions packed sessions
   */
  public async keep(sessions: readonly StoredSession[]): Promise<void> {
    if (sessions.length > 0) await this.store?.put(sessions, this.timeout)
  }

  /**
   * Takes a session from the store, or null
   * @param token what the client came with
   */
  public async take(token: string): Promise<Uint8Array | null> {
    return (await this.store?.take(RecordCodec.keyOf(token))) ?? null
  }

  /**
   * Puts a session back for the client's next try
   * @param token what the client came with
   * @param bytes the packed session
   */
  public async putBack(token: string, bytes: Uint8Array): Promise<void> {
    await this.keep([{ key: RecordCodec.keyOf(token), bytes }])
  }

  /**
   * Unpacks a session, or null for one from another release
   * @param bytes the packed session
   */
  public unpack(bytes: Uint8Array): SessionRecord | null {
    return this.codec.decode(bytes)
  }

  /**
   * Whether a server could have made a token
   * @param token token from a client
   */
  public static isToken(token: string): boolean {
    return ResumeTerms.format.test(token)
  }

  /**
   * Shard a token came from, or null
   * @param token token from a client
   */
  public static shardOf(token: string): number | null {
    const dot = token.indexOf('.')
    if (dot < 1) return null

    const shard = Number(token.slice(0, dot))
    return Number.isInteger(shard) && shard >= 0 ? shard : null
  }

  /**
   * Whether a client may have the store and other shards searched
   * @param session session on the new connection
   */
  public allows(session: Session): boolean {
    if (this.maxLookups === null) return true

    const { origin } = session.internals
    if (origin === '') return true

    return this.lookups.take(
      MemoryLimitStore.sourceKey(origin),
      this.maxLookups,
      ResumeTerms.lookupWindow,
    )
  }

  /**
   * The session behind a token, or null
   * @param token token from a client
   */
  public find(token: string): ResumeCarrier | null {
    return this.carriers.get(token) ?? null
  }

  /**
   * Waits for a player to come back
   * @param carrier session that dropped
   */
  public park(carrier: ResumeCarrier): void {
    const { crowds } = this
    const { origin } = carrier.session.internals
    if (crowds !== null && origin !== '') {
      const address = MemoryLimitStore.sourceKey(origin)
      crowds.delete(carrier)
      crowds.least(address)?.expire()
      crowds.add(carrier, address)
    }

    if (this.expiry.size >= this.maxDropped) this.expiry.least?.expire()

    this.expiry.add(carrier)
  }

  /**
   * Stops waiting for a player who's back
   * @param carrier session that came back
   */
  public unpark(carrier: ResumeCarrier): void {
    this.expiry.delete(carrier)
    this.crowds?.delete(carrier)
  }

  /**
   * Forgets a session that ended
   * @param carrier session that ended
   */
  public forget(carrier: ResumeCarrier): void {
    this.unpark(carrier)
    this.carriers.delete(carrier.token)

    const alias = this.aliases.get(carrier.token)
    if (alias !== undefined) {
      this.aliases.delete(alias)
      this.aliases.delete(carrier.token)
      this.carriers.delete(alias)
    }

    carrier.session.internals.handoff?.unlist(carrier.token)
  }

  /**
   * Whether every server on this protocol has stopped
   */
  public get isClosed(): boolean {
    return this.stopped
  }

  /**
   * Notes that a server started
   */
  public start(store: SessionStore | null): void {
    this.servers += 1
    this.store = store ?? this.store
    this.halting = false
    this.stopped = false
  }

  /**
   * Ends every dropped session once the last server stops
   */
  public stop(): void {
    this.servers -= 1
    if (this.servers > 0) return

    this.stopped = true
    for (;;) {
      const carrier = this.expiry.oldest
      if (carrier === null) return

      carrier.expire()
    }
  }

  /**
   * Makes up a token nobody can guess
   * @param session session it's for
   */
  private token(session: Session): string {
    const shard = session.internals.handoff?.shard ?? null
    const secret = randomBytes(16).toString('base64url')
    return shard === null ? secret : `${String(shard)}.${secret}`
  }

  /**
   * Starts carrying a session
   * @param token what the client comes back with
   * @param session the session
   */
  private list(token: string, session: Session): ResumeCarrier {
    const carrier = new ResumeCarrier(token, session, this)
    this.carriers.set(token, carrier)
    session.internals.handoff?.list(token)
    return carrier
  }

  /**
   * Why the options can't be used, or null
   * @param options what the caller asked for
   */
  private static refusal(options: ResumeOptions): string | null {
    const { timeout = ResumeTerms.defaultTimeout } = options
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 2 ** 31 - 1) {
      return 'Resume timeout is invalid'
    }

    const isLimit = (limit: number | undefined): boolean =>
      limit === undefined || (Number.isInteger(limit) && limit >= 1)
    if (
      !isLimit(options.maxDropped) ||
      !isLimit(options.maxDroppedPerAddress)
    ) {
      return 'Dropped session limit is invalid'
    }

    return isLimit(options.maxLookupsPerAddress)
      ? null
      : 'Lookup limit is invalid'
  }
}
