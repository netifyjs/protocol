import { ByteBuf, type Outbound, type OutboundFactory } from '@netifyjs/netify'

/**
 * Takes each frame a moved session writes
 * @param source holds the frame, borrowed for the call
 * @param start where it begins
 * @param size how many bytes it takes
 */
export type TunnelSink = (
  source: Uint8Array,
  start: number,
  size: number,
) => void

/**
 * Outgoing side of a moved session, handing each frame to the shard it came from
 * @class
 */
export class TunnelOutbound implements Outbound {
  /**
   * Room encoders write into, shared by every moved session
   */
  private static scratch: Uint8Array = new Uint8Array(4096)

  /**
   * Where frames go
   */
  private readonly sink: TunnelSink

  /**
   * Bytes the last reserve asked for
   */
  private reserved: number

  /**
   * Bytes handed on so far
   */
  private written: number

  /**
   * Error it stopped with, or null
   */
  private failure: Error | null

  /**
   * @param sink where frames go
   */
  public constructor(sink: TunnelSink) {
    this.sink = sink
    this.reserved = 0
    this.written = 0
    this.failure = null
  }

  /**
   * Builds the outbound side for one moved session
   * @param sink where its frames go
   */
  public static factory(sink: TunnelSink): OutboundFactory {
    return (): Outbound => new TunnelOutbound(sink)
  }

  /**
   * Always writable, the shard batch takes everything
   */
  public readonly isWritable: boolean = true

  /**
   * Nothing ever waits here
   */
  public readonly pendingBytes: number = 0

  /**
   * Bytes handed on so far
   */
  public get writtenBytes(): number {
    return this.written
  }

  /**
   * Array that reserved room points into
   */
  public get stagingBuffer(): Uint8Array {
    return TunnelOutbound.scratch
  }

  /**
   * Hands bytes or a buffer's readable part on
   * @param message what the head was given
   */
  public write(message: unknown): void {
    if (this.failure !== null) return

    if (message instanceof ByteBuf) {
      const size = message.readableBytes
      this.pass(message.array, message.arrayOffset + message.readerIndex, size)
      return
    }

    if (!(message instanceof Uint8Array)) {
      throw new TypeError('Message type is not supported')
    }

    this.pass(message, 0, message.length)
  }

  /**
   * Makes room in the shared scratch and says where it starts, or -1
   * @param size bytes wanted
   */
  public reserve(size: number): number {
    if (this.failure !== null) return -1

    if (TunnelOutbound.scratch.length < size) {
      TunnelOutbound.scratch = new Uint8Array(
        Math.max(size, TunnelOutbound.scratch.length * 2),
      )
    }

    this.reserved = size
    return 0
  }

  /**
   * Hands on what was written into reserved room
   * @param unused bytes of the room left over
   */
  public commit(unused = 0): void {
    const size = this.reserved - unused

    this.reserved = 0
    if (size > 0) this.pass(TunnelOutbound.scratch, 0, size)
  }

  /**
   * Nothing to do, the shard batch goes out at the end of the turn
   */
  public flush(): void {
    return
  }

  /**
   * Nothing to do, frames are handed on as they come
   */
  public send(): void {
    return
  }

  /**
   * Nothing to do, there's no socket to drain
   */
  public drain(): void {
    return
  }

  /**
   * Settles straight away, frames are handed on as they come
   */
  public flushed(): Promise<void> {
    return this.failure === null
      ? Promise.resolve()
      : Promise.reject(this.failure)
  }

  /**
   * Nothing to do, frames leaving don't touch reads
   */
  public reading(): void {
    return
  }

  /**
   * Refuses later writes
   * @param error why it stopped
   */
  public fail(error: Error): void {
    this.failure ??= error
  }

  /**
   * Gives a frame to the sink and counts it
   * @param source array the frame lives in
   * @param start where it begins
   * @param size how many bytes it takes
   */
  private pass(source: Uint8Array, start: number, size: number): void {
    if (size === 0) return

    this.written += size
    this.sink(source, start, size)
  }
}
