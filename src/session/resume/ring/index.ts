import { RingQueue } from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import type { Session } from '../../../dispatch/session/index.ts'
import { ReliableCodec } from '../../../protocol/reliable/index.ts'

/**
 * One buffered outbound frame waiting for acknowledgement
 */
export type BufferedFrame = {
  /**
   * Monotonic sequence number starting at 1
   */
  readonly seq: number

  /**
   * Copied wire bytes for the frame
   */
  readonly bytes: Uint8Array
}

/**
 * Bounded per-session outbound replay buffer with acknowledgement and delivery
 * @class
 */
export class ReplayRing {
  /**
   * Ring queue of unacknowledged outbound frames
   */
  private readonly buffer: RingQueue<BufferedFrame>

  /**
   * Total byte length across frames in the replay ring
   */
  private bufferedBytes: number

  /**
   * Last sequence number assigned to a recorded frame
   */
  private nextSeq: number

  /**
   * Starts with an empty replay ring
   */
  public constructor() {
    this.buffer = new RingQueue<BufferedFrame>()
    this.bufferedBytes = 0
    this.nextSeq = 0
  }

  /**
   * Records an outbound frame under packet and byte caps and returns its sequence number
   * @param encodedBytes encoded packet bytes to copy
   * @param maxPackets maximum buffered frames
   * @param maxBytes maximum buffered bytes
   */
  public record(
    encodedBytes: Uint8Array,
    maxPackets: number,
    maxBytes: number,
  ): number {
    this.nextSeq += 1
    const seq = this.nextSeq
    if (maxPackets === 0 || maxBytes === 0) return seq

    if (encodedBytes.length > maxBytes) {
      this.clear()
      return seq
    }

    const copy = encodedBytes.slice()
    this.buffer.push({
      /**
       * Assigned monotonic sequence number
       */
      seq,
      /**
       * Isolated copy of the frame bytes
       */
      bytes: copy,
    })
    this.bufferedBytes += copy.length

    while (this.buffer.length > maxPackets || this.bufferedBytes > maxBytes) {
      const evicted = this.buffer.shift()
      if (evicted === undefined) break

      this.bufferedBytes -= evicted.bytes.length
    }

    return seq
  }

  /**
   * Drops frames from the head of the ring up to an acknowledged sequence
   * @param seq highest acknowledged sequence number
   */
  public ack(seq: number): void {
    while (this.buffer.length > 0) {
      const head = this.buffer.peek()
      if (head === undefined || head.seq > seq) break

      this.buffer.shift()
      this.bufferedBytes -= head.bytes.length
    }
  }

  /**
   * Replays buffered outbound frames onto a resumed session and returns the delivered count
   * @param session target live session
   */
  public replay<U>(session: Session<U>): number {
    const total = this.buffer.length
    if (total === 0) return 0

    const peer = session.peer
    const codec = peer === null ? PacketCodec.on(session.channel) : null
    const streamBatch = peer === null && codec?.framed() !== true && total > 1
    let replayed = 0

    if (peer === null && codec !== null && codec.framed() && total > 1) {
      const direct = session.directOutbound === codec
      let directQueued = false
      let channelQueued = false

      for (let index = 0; index < total; index++) {
        if (!session.active) break

        const frame = this.buffer.at(index)
        if (frame === undefined) continue

        if (direct) {
          const raw = codec.rawFrame(frame.bytes)
          if (raw !== null) {
            if (channelQueued) {
              session.channel.flush()
              channelQueued = false
            }

            session.channel.queueOutbound(raw)
            directQueued = true
            replayed += 1
            continue
          }

          if (directQueued) {
            session.channel.flushDirect()
            directQueued = false
          }
        }

        session.channel.write(codec.frame(frame.bytes))
        channelQueued = true
        replayed += 1
      }

      if (session.active) {
        if (directQueued) session.channel.flushDirect()
        if (channelQueued) session.channel.flush()
      }

      return replayed
    }

    if (streamBatch) {
      const direct = codec !== null && session.directOutbound === codec
      for (let index = 0; index < total; index++) {
        if (!session.active) break

        const frame = this.buffer.at(index)
        if (frame === undefined) continue

        if (direct) session.channel.queueOutbound(frame.bytes)
        else session.channel.write(frame.bytes)

        replayed += 1
      }

      if (replayed > 0 && session.active) {
        if (direct) session.channel.flushDirect()
        else session.channel.flush()
      }

      return replayed
    }

    for (let index = 0; index < total; index++) {
      if (!session.active) break

      const frame = this.buffer.at(index)
      if (frame === undefined) continue

      if (!ReplayRing.deliverBytes<U>(session, frame.bytes)) break

      replayed += 1
    }

    return replayed
  }

  /**
   * Empties every buffered frame and resets the byte total
   */
  public clear(): void {
    this.buffer.clear()
    this.bufferedBytes = 0
  }

  /**
   * Delivers pre-encoded wire bytes onto a stream, WebSocket or reliable UDP session
   * @param session target live session
   * @param bytes pre-encoded frame bytes
   */
  private static deliverBytes<U>(
    session: Session<U>,
    bytes: Uint8Array,
  ): boolean {
    if (!session.active) return false

    const peer = session.peer
    if (peer !== null) {
      const reliable = ReliableCodec.on(session.channel)
      if (reliable === null) return false

      let lane = reliable.defaultLane
      if (reliable.hasLanes && session.protocol !== null) {
        const type = session.protocol.packetType(bytes)
        if (type !== null) lane = reliable.laneForType(type)
      }

      peer.send(lane, bytes)
      return true
    }

    const codec = PacketCodec.on(session.channel)
    if (codec?.framed() === true) {
      if (session.directOutbound === codec) {
        const raw = codec.rawFrame(bytes)
        if (raw !== null) {
          session.channel.queueOutbound(raw)
          session.channel.flushDirect()
          return true
        }
      }

      session.channel.writeAndFlush(codec.frame(bytes))
      return true
    }

    if (codec !== null && session.directOutbound === codec) {
      session.channel.send(bytes)
      return true
    }

    session.channel.writeAndFlush(bytes)
    return true
  }
}
