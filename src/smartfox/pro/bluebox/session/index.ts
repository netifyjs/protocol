import type { Channel } from '@netifyjs/netify'

import type { BlueBoxTransport } from '../transport/index.ts'

/**
 * One client tunnelled over HTTP
 * @class
 */
export class BlueBoxSession {
  /**
   * The 32 characters the client sends with every request
   */
  public readonly id: string

  /**
   * The connection handlers see
   */
  public readonly channel: Channel

  /**
   * Where replies wait for a poll
   */
  public readonly transport: BlueBoxTransport

  /**
   * Time of the client's last request in ms
   */
  public seen: number

  /**
   * @param id the 32 characters the client sends with every request
   * @param channel the connection handlers see
   * @param transport where replies wait for a poll
   * @param seen time of the client's first request in ms
   */
  private constructor(
    id: string,
    channel: Channel,
    transport: BlueBoxTransport,
    seen: number,
  ) {
    this.id = id
    this.channel = channel
    this.transport = transport
    this.seen = seen
  }

  /**
   * A session that was just opened
   * @param id the 32 characters the client sends with every request
   * @param channel the connection handlers see
   * @param transport where replies wait for a poll
   * @param seen time of the client's first request in ms
   */
  public static of(
    id: string,
    channel: Channel,
    transport: BlueBoxTransport,
    seen: number,
  ): BlueBoxSession {
    return new BlueBoxSession(id, channel, transport, seen)
  }
}
