import { AttributeKey, type ShardLink, type ShardMap } from '@netifyjs/netify'

import type { LimitStore } from '../../../guard/limit/index.ts'
import { MemoryLimitStore } from '../../../guard/memory/index.ts'
import type { Role } from '../../../protocol/index.ts'
import { Landing } from '../landing/index.ts'
import { ArrivalStrikes } from '../strikes/index.ts'
import { Move } from '../../../control/move/index.ts'

/**
 * Where players move between shards
 */
export type HandoffOptions = {
  /**
   * The shard's link to the others, needed on servers
   */
  readonly link?: ShardLink

  /**
   * Which port each shard listens on, needed on servers
   */
  readonly shards?: ShardMap

  /**
   * Host clients reach the other shards on, the one they used by default
   */
  readonly host?: string

  /**
   * Where failed arrivals are counted, this process by default
   */
  readonly store?: LimitStore

  /**
   * Allows client shard redirects to a different host, false by default
   */
  readonly allowCrossHostMove?: boolean
}

/**
 * How one end moves players between shards
 * @class
 */
export class Handoff {
  /**
   * Token a client carries to its next connection
   */
  public static readonly token: AttributeKey<string> = new AttributeKey<string>(
    'netify:protocol:handoff',
  )

  /**
   * Format of tokens produced by ShardLink.handoff
   */
  private static readonly tokenFormat: RegExp =
    /^(?:0|[1-9]\d{0,4})\.[A-Za-z0-9][A-Za-z0-9-]{0,57}$/

  /**
   * Which end this is
   */
  public readonly role: Role

  /**
   * The shard's link to the others, or null on clients
   */
  private readonly link: ShardLink | null

  /**
   * Ports of every shard, or null on clients
   */
  private readonly shards: ShardMap | null

  /**
   * Host sent along with each move, empty for the same one
   */
  private readonly host: string

  /**
   * Failed arrivals of each address
   */
  private readonly strikes: ArrivalStrikes

  /**
   * Whether client shard redirects may switch hosts
   */
  public readonly allowCrossHostMove: boolean

  /**
   * @param role which end this is
   * @param link the shard's link, or null
   * @param shards ports of every shard, or null
   * @param host host sent with each move
   * @param store where failed arrivals are counted
   * @param allowCrossHostMove whether client redirects may switch hosts
   */
  private constructor(
    role: Role,
    link: ShardLink | null,
    shards: ShardMap | null,
    host: string,
    store: LimitStore,
    allowCrossHostMove: boolean,
  ) {
    this.role = role
    this.link = link
    this.shards = shards
    this.host = host
    this.strikes = new ArrivalStrikes(store)
    this.allowCrossHostMove = allowCrossHostMove
  }

  /**
   * Terms for one end, checked up front
   * @param role which end this is
   * @param options the link and shard ports
   */
  public static of(role: Role, options: HandoffOptions): Handoff {
    const reason = Handoff.refusal(role, options)
    if (reason !== null) throw new Error(reason)

    return new Handoff(
      role,
      options.link ?? null,
      options.shards ?? null,
      options.host ?? '',
      options.store ?? new MemoryLimitStore(),
      options.allowCrossHostMove === true,
    )
  }

  /**
   * Hands a player's state to another shard and says where to go
   * @param shard the new shard
   * @param state what the new shard picks up
   */
  public depart(shard: number, state: unknown): Move {
    const link = this.link
    const shards = this.shards
    if (link === null || shards === null) {
      throw new Error('Only servers move players')
    }

    if (shard === link.id) throw new Error('Player is already on this shard')

    const token = link.handoffs.start(shard, state)
    return Move.of({ host: this.host, port: shards.portOf(shard), token })
  }

  /**
   * Shard this end runs on, or null
   */
  public get shard(): number | null {
    return this.link?.id ?? null
  }

  /**
   * Lets other shards find a session
   * @param token what the client comes back with
   */
  public list(token: string): void {
    this.link?.sessions.add(token)
  }

  /**
   * Forgets a session that ended
   * @param token what the client would come back with
   */
  public unlist(token: string): void {
    this.link?.sessions.delete(token)
  }

  /**
   * Sends a client back to the shard with its session, or null
   * @param shard shard the session came from
   * @param token what the client came back with
   */
  public async reroute(shard: number, token: string): Promise<Move | null> {
    const { link, shards } = this
    if (link === null || shards === null || shard === link.id) return null
    if (shard >= shards.count || !link.members.has(shard)) return null
    if (!(await link.sessions.isOn(shard, token))) return null

    return Move.of({ host: this.host, port: shards.portOf(shard), token })
  }

  /**
   * Whether an address has failed to arrive too often
   * @param address where the player connects from
   */
  public isBlocked(address: string): boolean {
    return this.strikes.isBlocked(address)
  }

  /**
   * Picks up a player who handed in a token
   * @param token from their old shard
   * @param address where they connect from
   */
  public async land(token: string, address: string): Promise<Landing> {
    const landing = await this.claim(token)
    if (!landing.arrived && landing.cause === null) {
      await this.strikes.add(address)
    }

    return landing
  }

  /**
   * Claims a player from the shard holding them
   * @param token from their old shard
   */
  private async claim(token: string): Promise<Landing> {
    const link = this.link
    const shards = this.shards
    if (link === null || shards === null) {
      throw new Error('Only servers move players')
    }

    if (token.length > 64 || !Handoff.tokenFormat.test(token)) {
      return Landing.lost()
    }

    const dot = token.indexOf('.')
    const origin = Number(token.slice(0, dot))
    if (!Number.isInteger(origin) || origin < 0 || origin >= shards.count) {
      return Landing.lost()
    }

    if (origin === link.id) {
      const state = await link.handoffs.recall<unknown>(token)
      return state === null ? Landing.lost() : Landing.arrived(state)
    }

    try {
      const state = await link.handoffs.claim<unknown>(token)
      if (state !== null) return Landing.arrived(state)

      return Landing.bounced(
        Move.of({
          host: this.host,
          port: shards.portOf(origin),
          token,
        }),
        null,
      )
    } catch (cause) {
      return Landing.bounced(
        Move.of({
          host: this.host,
          port: shards.portOf(origin),
          token,
        }),
        cause,
      )
    }
  }

  /**
   * Why these terms can't work, or null
   * @param role which end this is
   * @param options the link and shard ports
   */
  private static refusal(role: Role, options: HandoffOptions): string | null {
    if (
      role === 'server' &&
      (options.link === undefined || options.shards === undefined)
    ) {
      return 'Shards are missing'
    }

    if ((options.host ?? '').length > 253) return 'Host is invalid'

    return null
  }
}
