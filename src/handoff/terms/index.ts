import { AttributeKey, type ShardLink, type ShardMap } from '@netifyjs/netify'

import type { Role } from '../../protocol/index.ts'
import { Landing } from '../landing/index.ts'
import { Move } from '../packets/index.ts'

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
  private static readonly tokenFormat: RegExp = /^\d+\.[A-Za-z0-9-]+$/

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
   * @param role which end this is
   * @param link the shard's link, or null
   * @param shards ports of every shard, or null
   * @param host host sent with each move
   */
  private constructor(
    role: Role,
    link: ShardLink | null,
    shards: ShardMap | null,
    host: string,
  ) {
    this.role = role
    this.link = link
    this.shards = shards
    this.host = host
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
   * Picks up a player who handed in a token
   * @param token from their old shard
   */
  public async land(token: string): Promise<Landing> {
    const link = this.link
    const shards = this.shards
    if (link === null || shards === null) {
      throw new Error('Only servers move players')
    }

    if (!Handoff.tokenFormat.test(token)) return Landing.lost()

    const dot = token.indexOf('.')
    const origin = Number(token.slice(0, dot))
    if (origin === link.id) {
      const state = await link.recall<unknown>(token)
      return state === null ? Landing.lost() : Landing.arrived(state)
    }

    if (!Number.isInteger(origin) || origin < 0 || origin >= shards.count) {
      return Landing.lost()
    }

    const back = Move.of({
      host: this.host,
      port: shards.portOf(origin),
      token,
    })
    try {
      const state = await link.claim<unknown>(token)
      return state === null
        ? Landing.bounced(back, null)
        : Landing.arrived(state)
    } catch (cause) {
      return Landing.bounced(back, cause)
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
