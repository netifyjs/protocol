/**
 * How the reliable UDP layer behaves, all optional
 */
export type EnetOptions = {
  /**
   * Largest datagram in bytes, 1200 by default
   */
  readonly mtu?: number

  /**
   * Most connections at once, 10000 by default
   */
  readonly maxPeers?: number

  /**
   * Most channels a client may ask for, 255 by default
   */
  readonly maxChannels?: number

  /**
   * Largest message in bytes, 512000 by default
   */
  readonly maxMessageSize?: number

  /**
   * Most buffered bytes per peer, four messages by default
   */
  readonly maxBuffered?: number

  /**
   * Most unacked reliable bytes on the wire per peer, 51200 by default
   */
  readonly maxInTransit?: number

  /**
   * Most unacked reliable commands on the wire per channel, 50 by default
   */
  readonly sendWindow?: number

  /**
   * How far ahead of the order a command may arrive, 256 by default
   */
  readonly window?: number

  /**
   * Wait in ms before an ack leaves alone, 5 by default
   */
  readonly ackDelay?: number

  /**
   * Wait in ms before queued messages leave, 5 by default
   */
  readonly sendDelay?: number

  /**
   * Quiet time before a ping, 1000 ms by default
   */
  readonly pingInterval?: number

  /**
   * Shortest wait before a first resend, 200 ms by default
   */
  readonly resendTimeout?: number

  /**
   * Largest resend wait as a multiple of the first, 32 by default
   */
  readonly resendLimit?: number

  /**
   * Shortest silence that ends a connection, 5000 ms by default
   */
  readonly minimumTimeout?: number

  /**
   * Longest silence a connection survives, 30000 ms by default
   */
  readonly maximumTimeout?: number

  /**
   * Bytes of datagrams the kernel holds for a server's socket, 4 MiB by default
   */
  readonly receiveBufferSize?: number

  /**
   * Bytes the kernel holds on the way out of a server's socket, the system's default if left out
   */
  readonly sendBufferSize?: number

  /**
   * Millisecond clock, the wall clock by default
   */
  readonly clock?: () => number
}

/**
 * Options with every default filled in
 * @class
 */
export class EnetSettings {
  /**
   * Smallest datagram size a client may ask for
   */
  public static readonly smallest: number = 576

  /**
   * Most ids the 2 byte peer id leaves room for
   */
  public static readonly ids: number = 0x7fff

  /**
   * Largest datagram in bytes
   */
  public readonly mtu: number

  /**
   * Most connections at once
   */
  public readonly maxPeers: number

  /**
   * Most channels a client may ask for
   */
  public readonly maxChannels: number

  /**
   * Largest message in bytes
   */
  public readonly maxMessageSize: number

  /**
   * Most buffered bytes per peer
   */
  public readonly maxBuffered: number

  /**
   * Most unacked reliable bytes on the wire per peer
   */
  public readonly maxInTransit: number

  /**
   * Most unacked reliable commands on the wire per channel
   */
  public readonly sendWindow: number

  /**
   * How far ahead of the order a command may arrive
   */
  public readonly window: number

  /**
   * Wait before an ack leaves alone, in ms
   */
  public readonly ackDelay: number

  /**
   * Wait before queued messages leave, in ms
   */
  public readonly sendDelay: number

  /**
   * Quiet time before a ping, in ms
   */
  public readonly pingInterval: number

  /**
   * Shortest wait before a first resend, in ms
   */
  public readonly resendTimeout: number

  /**
   * Largest resend wait as a multiple of the first
   */
  public readonly resendLimit: number

  /**
   * Shortest silence that ends a connection, in ms
   */
  public readonly minimumTimeout: number

  /**
   * Longest silence a connection survives, in ms
   */
  public readonly maximumTimeout: number

  /**
   * Bytes of datagrams the kernel holds for a server's socket
   */
  public readonly receiveBufferSize: number

  /**
   * Bytes the kernel holds on the way out of a server's socket, or null
   */
  public readonly sendBufferSize: number | null

  /**
   * Millisecond clock
   */
  public readonly clock: () => number

  /**
   * @param options what the caller chose
   */
  private constructor(options: EnetOptions) {
    this.mtu = options.mtu ?? 1200
    this.maxPeers = options.maxPeers ?? 10_000
    this.maxChannels = options.maxChannels ?? 255
    this.maxMessageSize = options.maxMessageSize ?? 512_000
    this.maxBuffered = options.maxBuffered ?? this.maxMessageSize * 4
    this.maxInTransit = options.maxInTransit ?? 51_200
    this.sendWindow = options.sendWindow ?? 50
    this.window = options.window ?? 256
    this.ackDelay = options.ackDelay ?? 5
    this.sendDelay = options.sendDelay ?? 5
    this.pingInterval = options.pingInterval ?? 1000
    this.resendTimeout = options.resendTimeout ?? 200
    this.resendLimit = options.resendLimit ?? 32
    this.minimumTimeout = options.minimumTimeout ?? 5000
    this.maximumTimeout = options.maximumTimeout ?? 30_000
    this.receiveBufferSize = options.receiveBufferSize ?? 4 * 1024 * 1024
    this.sendBufferSize = options.sendBufferSize ?? null
    this.clock =
      options.clock ??
      ((): number => Math.floor(performance.timeOrigin + performance.now()))
  }

  /**
   * Settings with the stock server's defaults where nothing was chosen
   * @param options what the caller chose
   */
  public static of(options: EnetOptions = {}): EnetSettings {
    const settings = new EnetSettings(options)
    const refusal = settings.refusal()
    if (refusal !== null) throw new RangeError(refusal)

    return settings
  }

  /**
   * Why these settings can't be used, or null
   */
  private refusal(): string | null {
    if (!(this.mtu >= EnetSettings.smallest && this.mtu <= 0xffff)) {
      return 'MTU is invalid'
    }

    if (!(this.maxPeers >= 1 && this.maxPeers <= EnetSettings.ids)) {
      return 'Peer limit is invalid'
    }

    if (!(this.maxChannels >= 1 && this.maxChannels <= 255)) {
      return 'Channel limit is invalid'
    }

    if (!(this.maxMessageSize >= 1)) return 'Message limit is invalid'
    if (!(this.maxBuffered >= this.maxMessageSize)) {
      return 'Buffer limit is invalid'
    }

    if (!(this.maxInTransit >= 1)) return 'Transit limit is invalid'
    if (!(this.sendWindow >= 1 && this.window >= this.sendWindow)) {
      return 'Window is invalid'
    }

    if (!(this.ackDelay >= 0 && this.sendDelay >= 0)) return 'Delay is invalid'
    if (!(this.pingInterval > 0)) return 'Ping interval is invalid'
    if (!(this.resendTimeout > 0 && this.resendLimit >= 1)) {
      return 'Resend timing is invalid'
    }

    if (!(
      this.minimumTimeout > 0 && this.maximumTimeout >= this.minimumTimeout
    )) {
      return 'Timeout is invalid'
    }

    if (!(this.receiveBufferSize >= 1 && (this.sendBufferSize ?? 1) >= 1)) {
      return 'Socket buffer is invalid'
    }

    return null
  }
}
