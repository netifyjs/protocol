import {
  EncoderError,
  WebSocketChannel,
  type Channel,
  type HandlerContext,
} from '@netifyjs/netify'

import type { Protocol } from '../../base/index.ts'
import type { DirectWriter } from '../../direct/index.ts'

/**
 * Direct outbound staging and pipeline eligibility helpers for codecs
 * @class
 */
export class CodecOutbound {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Whether the codec is the sole outbound handler and can write straight to transport
   * @param context pipeline context for the codec, or null
   * @param framed whether the codec wraps packets in transport frames
   * @param directFrame whether the framed codec supports raw WebSocket writes
   * @param hasDirect whether the protocol exposes a direct stream writer
   */
  public static isSole(
    context: HandlerContext | null,
    framed: boolean,
    directFrame: boolean,
    hasDirect: boolean,
  ): boolean {
    if (
      context === null ||
      !context.writesToSocket ||
      !context.flushesToSocket
    ) {
      return false
    }

    if (framed) {
      if (!(context.channel instanceof WebSocketChannel) || !directFrame) {
        return false
      }
    } else if (!hasDirect) {
      return false
    }

    for (
      let cursor = context.next;
      cursor !== null && cursor.next !== null;
      cursor = cursor.next
    ) {
      const handler = cursor.handler as {
        readonly write?: unknown
        readonly flush?: unknown
      }
      if (
        typeof handler.write === 'function' ||
        typeof handler.flush === 'function'
      ) {
        return false
      }
    }

    return true
  }

  /**
   * Writes a stream packet straight into the socket slab, optionally flushing
   * @param protocol owning wire protocol
   * @param writer direct writer for the protocol, or null
   * @param context pipeline context for error reporting, or null
   * @param channel connection to write onto
   * @param message anything heading out
   * @param flush whether to flush the outbound buffer immediately
   */
  public static writeDirect(
    protocol: Protocol,
    writer: DirectWriter | null,
    context: HandlerContext | null,
    channel: Channel,
    message: unknown,
    flush: boolean,
  ): boolean {
    if (writer === null) return false

    let room: number
    try {
      room = writer.measure(message)
    } catch (cause) {
      context?.fireExceptionCaught(
        new EncoderError('Encoding failed', { cause }),
      )
      return true
    }

    if (room < 0) return false

    const offset = channel.reserve(room)
    if (offset < 0) {
      let bytes: Uint8Array | null
      try {
        bytes = protocol.encode(message)
      } catch (cause) {
        context?.fireExceptionCaught(
          new EncoderError('Encoding failed', { cause }),
        )
        return true
      }

      if (bytes === null) return false

      channel.queueOutbound(bytes)
      if (flush) channel.flushDirect()
      return true
    }

    let taken: number
    try {
      taken = writer.write(message, channel.stagingBuffer, offset)
    } catch (cause) {
      channel.commit(room)
      context?.fireExceptionCaught(
        new EncoderError('Encoding failed', { cause }),
      )
      return true
    }

    channel.commit(taken < 0 ? room : room - taken)
    if (taken < 0) return false
    if (flush) channel.flushDirect()
    return true
  }

  /**
   * Writes the front of a batch in one piece and says how many went in
   * @param writer direct writer for the protocol, or null
   * @param channel connection to write onto
   * @param packets packets in order
   */
  public static stageMany(
    writer: DirectWriter | null,
    channel: Channel,
    packets: readonly object[],
  ): number {
    const batch = writer?.measureMany?.(packets)
    if (batch === undefined || batch.count < 2) return 0

    const { count, room } = batch
    const offset = channel.reserve(room)
    if (offset < 0) return 0

    try {
      const { stagingBuffer } = channel
      const taken =
        writer?.writeMany?.(packets, count, stagingBuffer, offset) ?? -1
      channel.commit(taken < 0 ? room : room - taken)
      return taken < 0 ? 0 : count
    } catch {
      channel.commit(room)
      return 0
    }
  }

  /**
   * Writes a packet straight into the channel's staging slab
   * @param writer direct writer for the protocol, or null
   * @param channel connection to write onto
   * @param message anything heading out
   */
  public static stage(
    writer: DirectWriter | null,
    channel: Channel,
    message: unknown,
  ): boolean {
    const room = writer === null ? -1 : writer.measure(message)
    if (writer === null || room < 0) return false

    const offset = channel.reserve(room)
    if (offset < 0) return false

    let taken = -1
    try {
      taken = writer.write(message, channel.stagingBuffer, offset)
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    } finally {
      channel.commit(taken < 0 ? room : room - taken)
    }

    return taken >= 0
  }
}
