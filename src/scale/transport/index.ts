import type { Transport } from '@netifyjs/netify'

/**
 * What a moved session's transport tells the tunnel
 */
export type TransportEvents = {
  /**
   * The session wrote bytes
   * @param bytes a borrowed view of what was written
   */
  wrote(bytes: Uint8Array): void

  /**
   * The session hung up
   */
  ended(): void
}

/**
 * Stands in for the socket of a session whose client is on another shard
 * @class
 */
export class TunnelTransport implements Transport {
  /**
   * Never a datagram socket
   */
  public readonly datagram: boolean = false

  /**
   * Where the client connected from
   */
  public readonly remoteAddress: string

  /**
   * Port the client connected from
   */
  public readonly remotePort: number

  /**
   * Whether either end hung up
   */
  public ended: boolean

  /**
   * Whether the session asked for reads to stop
   */
  public paused: boolean

  /**
   * Hears what the session does
   */
  private readonly events: TransportEvents

  /**
   * @param remoteAddress where the client connected from
   * @param remotePort port the client connected from
   * @param events hears what the session does
   */
  public constructor(
    remoteAddress: string,
    remotePort: number,
    events: TransportEvents,
  ) {
    this.remoteAddress = remoteAddress
    this.remotePort = remotePort
    this.events = events
    this.ended = false
    this.paused = false
  }

  /**
   * Sends bytes towards the client
   * @param bytes what the session wrote
   */
  public write(bytes: Uint8Array): number {
    if (this.ended) return -1

    this.events.wrote(bytes)
    return bytes.length
  }

  /**
   * Tells the client's shard to hang up
   */
  public end(): void {
    if (this.ended) return

    this.ended = true
    this.events.ended()
  }

  /**
   * Stops writes after the client went away
   */
  public cut(): void {
    this.ended = true
  }

  /**
   * Notes that the session asked for reads to stop
   */
  public pause(): void {
    this.paused = true
  }

  /**
   * Notes that the session takes reads again
   */
  public resume(): void {
    this.paused = false
  }
}
