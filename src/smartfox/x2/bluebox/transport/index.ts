import type { Transport } from '@netifyjs/netify'

/**
 * Outbox of a tunnelled connection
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
   * Framed packets written since the last poll
   */
  private pending: Uint8Array[]

  /**
   * Wakes the poll that's being held open, or null
   */
  private waiter: (() => void) | null

  /**
   * @param remoteAddress where the client's first request came from
   * @param remotePort port the client's first request came from
   */
  public constructor(remoteAddress: string, remotePort: number) {
    this.remoteAddress = remoteAddress
    this.remotePort = remotePort
    this.ended = false
    this.paused = false
    this.pending = []
    this.waiter = null
  }

  /**
   * Queues bytes for the next poll
   * @param bytes framed packets
   */
  public write(bytes: Uint8Array): number {
    if (this.ended) return -1

    this.pending.push(bytes.slice())
    this.wake()

    return bytes.length
  }

  /**
   * Notes that the server hung up
   */
  public end(): void {
    this.ended = true
    this.wake()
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
   * Everything queued, waiting a while if there's nothing yet
   * @param hold longest wait in ms
   */
  public async take(hold: number): Promise<Uint8Array> {
    this.wake()

    if (this.pending.length === 0 && !this.ended && hold > 0) {
      await new Promise<void>((resolve: () => void): void => {
        const timer = setTimeout(resolve, hold)

        this.waiter = (): void => {
          clearTimeout(timer)
          setImmediate(resolve)
        }
      })
      this.waiter = null
    }

    const bytes = Buffer.concat(this.pending)
    this.pending = []

    return bytes
  }

  /**
   * Lets go of the poll that's being held open
   */
  private wake(): void {
    const waiter = this.waiter
    this.waiter = null

    if (waiter !== null) waiter()
  }
}
