import { AttributeKey, type ShardLink, type ShardMap } from '@netifyjs/netify'

import type { LimitStore } from '../../../guard/limit/index.ts'
import { MemoryLimitStore } from '../../../guard/memory/index.ts'
import type { Role } from '../../../protocol/index.ts'
import { Landing } from '../landing/index.ts'
import { Move } from '../packets/move/index.ts'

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
   * Rate limit store for arrival claims, an in-process store by default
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
   * Most arrival claims one address can attempt per window
   */
  private static readonly arrivalLimit: number = 20

  /**
   * Window over which arrival attempts are counted, in ms
   */
  private static readonly arrivalWindow: number = 10_000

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
   * Per-address rate limiter for unauthenticated arrival claims
   */
  private readonly arrivals: LimitStore

  /**
   * Whether client shard redirects may switch hosts
   */
  public readonly allowCrossHostMove: boolean

  /**
   * @param role which end this is
   * @param link the shard's link, or null
   * @param shards ports of every shard, or null
   * @param host host sent with each move
   * @param store arrival rate limit store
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
    this.arrivals = store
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

    const token = link.handoff(shard, state)
    return Move.of({ host: this.host, port: shards.portOf(shard), token })
  }

  /**
   * Whether an address may attempt another arrival claim
   * @param address remote address of the arriving connection
   */
  public allow(address: string): boolean | Promise<boolean> {
    return this.arrivals.take(
      Handoff.sourceKey(address),
      Handoff.arrivalLimit,
      Handoff.arrivalWindow,
    )
  }

  /**
   * Picks up a player who handed in a token
   * @param token from their old shard
   */
  public async land(token: string): Promise<Landing> {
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
      const state = await link.recall<unknown>(token)
      return state === null ? Landing.lost() : Landing.arrived(state)
    }

    try {
      const state = await link.claim<unknown>(token)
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
   * Normalises an address into an IPv4 host or IPv6 /64 bucket
   * @param address remote address
   */
  private static sourceKey(address: string): string {
    return MemoryLimitStore.sourceKey(address)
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
