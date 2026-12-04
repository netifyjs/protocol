import type { Transport } from '@netifyjs/netify'

/**
 * A socket that throws away everything written to it
 * @class
 */
export class SinkTransport implements Transport {
  /**
   * Never a datagram socket
   */
  public readonly datagram: boolean = false

  /**
   * No peer
   */
  public readonly remoteAddress: string = ''

  /**
   * No peer
   */
  public readonly remotePort: number = 0

  /**
   * Takes the bytes and drops them
   * @param bytes what was written
   */
  public write(bytes: Uint8Array): number {
    return bytes.length
  }

  /**
   * Nothing to shut down
   */
  public end(): void {
    return
  }

  /**
   * Nothing to pause
   */
  public pause(): void {
    return
  }

  /**
   * Nothing to resume
   */
  public resume(): void {
    return
  }
}
