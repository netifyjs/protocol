import type { Transport } from '@netifyjs/netify'

/**
 * A socket with nobody on the other end, for channels that only hold subscriptions
 * @class
 */
export class SinkTransport implements Transport {
  /**
   * No peer
   */
  public readonly remoteAddress: string = ''

  /**
   * No peer
   */
  public readonly remotePort: number = 0

  /**
   * Takes everything and drops it
   * @param bytes what was written
   */
  public write(bytes: Uint8Array): number {
    return bytes.length
  }

  /**
   * Nothing to end
   */
  public end(): void {
    return
  }

  /**
   * Nothing ever arrives
   */
  public pause(): boolean {
    return true
  }

  /**
   * Nothing to resume
   */
  public resume(): void {
    return
  }
}
