import type { ShardLink } from '@netifyjs/netify'

import { Courier } from '../courier/index.ts'

/**
 * Answers a request for a session that lives on this shard
 * @param request what a client asked
 */
export type SwitchboardLocal<Q, A> = (request: Q) => A | Promise<A>

/**
 * Sends each request to the shard that holds its session, however long the answer takes
 * @class
 */
export class Switchboard<Q, A> {
  /**
   * Hex digits of an id that name its shard
   */
  private static readonly digits: number = 4

  /**
   * Asks other shards, or null on a lone one
   */
  private readonly courier: Courier | null

  /**
   * @param link connects the shards, or null
   * @param topic goes in front of the link topics used
   * @param local answers requests for sessions on this shard
   */
  private constructor(
    link: ShardLink | null,
    topic: string,
    local: SwitchboardLocal<Q, A>,
  ) {
    this.courier =
      link === null || (!link.isDynamic && link.count < 2)
        ? null
        : Courier.of(link, topic)
    this.courier?.answer('request', (request: unknown): A | Promise<A> =>
      local(request as Q),
    )
  }

  /**
   * A switchboard for one kind of session
   * @param link connects the shards, or null
   * @param topic goes in front of the link topics used
   * @param local answers requests for sessions on this shard
   */
  public static of<Q, A>(
    link: ShardLink | null,
    topic: string,
    local: SwitchboardLocal<Q, A>,
  ): Switchboard<Q, A> {
    return new Switchboard<Q, A>(link, topic, local)
  }

  /**
   * A fresh session id that names this shard
   */
  public mint(): string {
    const id = crypto.randomUUID().replaceAll('-', '')
    const courier = this.courier
    if (courier === null) return id

    const shard = courier.shard.toString(16).padStart(Switchboard.digits, '0')
    return `${shard}${id.slice(Switchboard.digits)}`
  }

  /**
   * Asks the shard that holds a session, or null if it lives here
   * @param id the session's id
   * @param request what a client asked
   */
  public route(id: string, request: Q): Promise<A> | null {
    const courier = this.courier
    if (courier === null) return null

    const shard = Number.parseInt(id.slice(0, Switchboard.digits), 16)
    if (!Number.isInteger(shard) || !courier.link.has(shard)) return null
    if (shard === courier.shard) return null

    return courier.ask<A>(shard, 'request', request)
  }

  /**
   * Stops answering other shards
   */
  public close(): void {
    this.courier?.close()
  }
}
