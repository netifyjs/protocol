import {
  ByteBuf,
  OutboundHandlerAdapter,
  type HandlerContext,
} from '@netifyjs/netify'

import type { Staging } from '../../codec/index.ts'

/**
 * Takes each frame a moved session writes
 * @param source holds the frame, borrowed for the call
 * @param start where it begins
 * @param size how many bytes it takes
 */
export type OutletSink = (
  source: Uint8Array,
  start: number,
  size: number,
) => void

/**
 * Catches a moved session's frames before they reach its outbox
 * @class
 */
export class TunnelOutlet extends OutboundHandlerAdapter implements Staging {
  /**
   * Room codecs write into, shared by every outlet
   */
  private static scratch: Uint8Array = new Uint8Array(4096)

  /**
   * Where frames go
   */
  private readonly sink: OutletSink

  /**
   * Bytes the last reserve asked for
   */
  private reserved: number

  /**
   * @param sink where frames go
   */
  public constructor(sink: OutletSink) {
    super()

    this.sink = sink
    this.reserved = 0
  }

  /**
   * Where reserved bytes get written
   */
  public get stagingBuffer(): Uint8Array {
    return TunnelOutlet.scratch
  }

  /**
   * Makes room for a frame and gives where it starts
   * @param size bytes the frame may take
   */
  public reserve(size: number): number {
    if (TunnelOutlet.scratch.length < size) {
      TunnelOutlet.scratch = new Uint8Array(
        Math.max(size, TunnelOutlet.scratch.length * 2),
      )
    }

    this.reserved = size
    return 0
  }

  /**
   * Sends what was written into the reserved room
   * @param unused bytes of the room left over
   */
  public commitStaged(unused = 0): void {
    const size = this.reserved - unused

    this.reserved = 0
    if (size > 0) this.sink(TunnelOutlet.scratch, 0, size)
  }

  /**
   * Sends a frame on its way and lets the rest through
   * @param context the connection
   * @param message a frame, or anything else
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    if (!(message instanceof ByteBuf)) return context.write(message)

    this.drain(message)
    return Promise.resolve()
  }

  /**
   * Sends a frame on its way without a promise
   * @param context the connection
   * @param message a frame, or anything else
   */
  public writeSync(context: HandlerContext, message: unknown): boolean {
    if (!(message instanceof ByteBuf)) return false

    this.drain(message)
    return true
  }

  /**
   * Hands the frame's unread bytes to the sink and marks them read
   * @param message the frame
   */
  private drain(message: ByteBuf): void {
    const size = message.readableBytes

    this.sink(message.array, message.arrayOffset + message.readerIndex, size)
    message.skipBytes(size)
  }
}
