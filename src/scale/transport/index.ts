import type { Transport } from '@netifyjs/netify'

import type { TunnelSink } from '../outbound/index.ts'

/**
 * Stands in for the socket of a session whose client is on another shard
 * @class
 */
export class TunnelTransport implements Transport {
  /**
   * The client's address on its own shard
   */
  public readonly remoteAddress: string

  /**
   * The client's port on its own shard
   */
  public readonly remotePort: number

  /**
   * Whether the session is over
   */
  public ended: boolean

  /**
   * Where frames go
   */
  private readonly sink: TunnelSink

  /**
   * Hears that the session ended here
   */
  private readonly over: () => void

  /**
   * @param remoteAddress the client's address on its own shard
   * @param remotePort the client's port on its own shard
   * @param sink where frames go
   * @param over hears that the session ended here
   */
  public constructor(
    remoteAddress: string,
    remotePort: number,
    sink: TunnelSink,
    over: () => void,
  ) {
    this.remoteAddress = remoteAddress
    this.remotePort = remotePort
    this.sink = sink
    this.over = over
    this.ended = false
  }

  /**
   * Hands bytes to the client's shard
   * @param bytes one or more whole frames
   */
  public write(bytes: Uint8Array): number {
    if (this.ended) return -1

    this.sink(bytes, 0, bytes.length)
    return bytes.length
  }

  /**
   * Ends the session and tells the client's shard
   */
  public end(): void {
    if (this.ended) return

    this.ended = true
    this.over()
  }

  /**
   * Ends the session without telling anyone
   */
  public cut(): void {
    this.ended = true
  }

  /**
   * Can't stop the other shard, so the channel holds reads back itself
   */
  public pause(): boolean {
    return false
  }

  /**
   * Nothing to resume
   */
  public resume(): void {
    return
  }
}
