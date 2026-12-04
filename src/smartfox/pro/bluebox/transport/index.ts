import type { Transport } from '@netifyjs/netify'

/**
 * Holds what a tunnelled connection is sent until its client polls
 * @class
 */
export class BlueBoxTransport implements Transport {
  /**
   * Never a datagram socket
   */
  public readonly datagram: boolean = false

  /**
   * Where the client's first request came from
   */
  public readonly remoteAddress: string

  /**
   * Port the client's first request came from
   */
  public readonly remotePort: number

  /**
   * Whether the server hung up
   */
  public ended: boolean

  /**
   * Whether the server asked for reads to stop
   */
  public paused: boolean

  /**
   * Turns queued bytes into text
   */
  private readonly decoder: TextDecoder

  /**
   * Bytes written since the last poll
   */
  private pending: Uint8Array[]

  /**
   * @param remoteAddress where the client's first request came from
   * @param remotePort port the client's first request came from
   */
  public constructor(remoteAddress: string, remotePort: number) {
    this.remoteAddress = remoteAddress
    this.remotePort = remotePort
    this.ended = false
    this.paused = false
    this.decoder = new TextDecoder()
    this.pending = []
  }

  /**
   * Queues bytes for the next poll
   * @param bytes zero terminated messages
   */
  public write(bytes: Uint8Array): number {
    if (this.ended) return -1

    this.pending.push(bytes.slice())
    return bytes.length
  }

  /**
   * Notes that the server hung up
   */
  public end(): void {
    this.ended = true
  }

  /**
   * Notes that the server asked for reads to stop
   */
  public pause(): void {
    this.paused = true
  }

  /**
   * Notes that the server takes reads again
   */
  public resume(): void {
    this.paused = false
  }

  /**
   * Every whole message queued so far, one per line
   */
  public drain(): string {
    if (this.pending.length === 0) return ''

    const bytes = Buffer.concat(this.pending)
    const end = bytes.lastIndexOf(0)
    if (end === -1) return ''

    this.pending = end + 1 < bytes.length ? [bytes.subarray(end + 1)] : []

    return this.decoder
      .decode(bytes.subarray(0, end + 1))
      .replaceAll('\0', '\n')
  }
}
