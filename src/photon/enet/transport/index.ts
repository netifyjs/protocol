import type { Transport } from '@netifyjs/netify'

import { Frame } from '../../frame/index.ts'
import type { EnetPeer } from '../peer/index.ts'

/**
 * Lets a virtual channel sit on one reliable UDP connection
 * @class
 */
export class EnetTransport implements Transport {
  /**
   * Every write is a message of its own
   */
  public readonly datagram: boolean = true

  /**
   * Where the other end's datagrams come from
   */
  public readonly remoteAddress: string

  /**
   * Port the other end's datagrams come from
   */
  public readonly remotePort: number

  /**
   * Whether the channel asked for reads to stop
   */
  public paused: boolean

  /**
   * The connection underneath
   */
  private readonly peer: EnetPeer

  /**
   * @param remoteAddress where the other end's datagrams come from
   * @param remotePort port the other end's datagrams come from
   * @param peer the connection underneath
   */
  public constructor(
    remoteAddress: string,
    remotePort: number,
    peer: EnetPeer,
  ) {
    this.remoteAddress = remoteAddress
    this.remotePort = remotePort
    this.paused = false
    this.peer = peer
  }

  /**
   * Sends raw bytes as one reliable message on channel 0
   * @param bytes a whole message
   */
  public write(bytes: Uint8Array): number {
    if (!this.peer.open) return -1

    this.peer.send(Frame.reliable(bytes))
    return bytes.length
  }

  /**
   * Hangs up after sending what's queued
   */
  public end(): void {
    this.peer.disconnect()
  }

  /**
   * Notes that the channel asked for reads to stop
   */
  public pause(): void {
    this.paused = true
  }

  /**
   * Notes that the channel takes reads again
   */
  public resume(): void {
    this.paused = false
  }
}
