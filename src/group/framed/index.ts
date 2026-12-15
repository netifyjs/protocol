import { EncoderError } from '@netifyjs/netify'

import type { Session } from '../../dispatch/session/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import type { GroupMembers } from '../members/index.ts'

/**
 * Wraps pre-encoded stream bytes for framed message members with per-codec caching
 * @class
 */
export class FramedSender<U = unknown> {
  /**
   * Turns packets into bytes
   */
  private readonly protocol: Protocol

  /**
   * Group membership and cached framed snapshots
   */
  private readonly members: GroupMembers<U>

  /**
   * @param protocol turns packets into bytes
   * @param members group membership and cached framed snapshots
   */
  public constructor(protocol: Protocol, members: GroupMembers<U>) {
    this.protocol = protocol
    this.members = members
  }

  /**
   * Sends pre-encoded stream bytes to framed message members
   * @param bytes pre-encoded stream bytes
   * @param except a member to leave out, or null
   */
  public sendBytes(bytes: Uint8Array, except: Session<U> | null): number {
    const list = this.members.messageSessions()
    if (list.length === 0 || (list.length === 1 && list[0] === except)) {
      return 0
    }

    const codecs = this.members.messageCodecList()
    const slow = this.members.slow
    const uniform = this.members.uniformDirectCodec()

    if (uniform !== null) {
      const raw = uniform.rawFrame(bytes)
      let framed: unknown = null
      let hasFramed = false
      let count = 0

      if (raw !== null) {
        for (let index = 0; index < list.length; index++) {
          const session = list[index]
          if (session === undefined || session === except) continue

          const channel = session.channel
          if (
            slow !== null &&
            (!channel.isWritable || slow.isTracked(channel)) &&
            !slow.check(channel, this.members.detachChannel)
          ) {
            continue
          }

          if (session.directOutbound === codecs[index]) {
            channel.queueOutbound(raw)
            channel.flushDirect()
          } else {
            if (!hasFramed) {
              framed = uniform.frame(bytes)
              hasFramed = true
            }

            channel.writeAndFlush(framed)
          }

          count += 1
        }

        return count
      }

      for (const session of list) {
        if (session === except) continue

        const channel = session.channel
        if (
          slow !== null &&
          (!channel.isWritable || slow.isTracked(channel)) &&
          !slow.check(channel, this.members.detachChannel)
        ) {
          continue
        }

        if (!hasFramed) {
          framed = uniform.frame(bytes)
          hasFramed = true
        }

        channel.writeAndFlush(framed)
        count += 1
      }

      return count
    }

    let lastCodecClass: unknown = null
    let lastRaw: Uint8Array | string | null = null
    let hasLastRaw = false
    let lastFramed: unknown = null
    let raws: Map<unknown, Uint8Array | string | null> | null = null
    let frames: Map<unknown, unknown> | null = null
    let count = 0

    for (let index = 0; index < list.length; index++) {
      const session = list[index]
      if (session === undefined || session === except) continue

      const channel = session.channel
      if (
        slow !== null &&
        (!channel.isWritable || slow.isTracked(channel)) &&
        !slow.check(channel, this.members.detachChannel)
      ) {
        continue
      }

      const codec = codecs[index] ?? null
      if (codec === null) {
        channel.writeAndFlush(bytes)
        count += 1
        continue
      }

      const codecClass: unknown = codec.constructor
      if (session.directOutbound === codec) {
        let raw: Uint8Array | string | null
        const cachedRaw = raws === null ? undefined : raws.get(codecClass)
        if (codecClass === lastCodecClass && hasLastRaw) {
          raw = lastRaw
        } else if (cachedRaw !== undefined) {
          raw = cachedRaw
        } else {
          raw = codec.rawFrame(bytes)
          if (lastCodecClass === null) {
            lastCodecClass = codecClass
            lastRaw = raw
            hasLastRaw = true
          } else if (codecClass === lastCodecClass) {
            lastRaw = raw
            hasLastRaw = true
          } else {
            raws ??= new Map<unknown, Uint8Array | string | null>()
            if (hasLastRaw) raws.set(lastCodecClass, lastRaw)
            raws.set(codecClass, raw)
          }
        }

        if (raw !== null) {
          channel.queueOutbound(raw)
          channel.flushDirect()
          count += 1
          continue
        }
      }

      let framed: unknown
      const cached = frames === null ? undefined : frames.get(codecClass)
      if (codecClass === lastCodecClass && lastFramed !== null) {
        framed = lastFramed
      } else if (cached !== undefined) {
        framed = cached
      } else {
        framed = codec.frame(bytes)
        if (lastCodecClass === null) {
          lastCodecClass = codecClass
          lastFramed = framed
        } else if (codecClass === lastCodecClass) {
          lastFramed = framed
        } else {
          frames ??= new Map<unknown, unknown>()
          if (lastFramed !== null) frames.set(lastCodecClass, lastFramed)
          frames.set(codecClass, framed)
        }
      }

      channel.writeAndFlush(framed)
      count += 1
    }

    return count
  }

  /**
   * Lazily encodes and sends stream bytes to matching framed members
   * @param packet what matching members hear
   * @param bytes already encoded wire bytes, or null
   * @param predicate chooses which members receive the packet
   */
  public sendBytesWhere(
    packet: object,
    bytes: Uint8Array | null,
    predicate: (session: Session<U>) => boolean,
  ): Uint8Array | null {
    const list = this.members.messageSessions()
    const codecs = this.members.messageCodecList()
    const slow = this.members.slow
    let encoded = bytes
    let lastCodecClass: unknown = null
    let lastRaw: Uint8Array | string | null = null
    let hasLastRaw = false
    let lastFramed: unknown = null
    let raws: Map<unknown, Uint8Array | string | null> | null = null
    let frames: Map<unknown, unknown> | null = null

    for (let index = 0; index < list.length; index++) {
      const session = list[index]
      if (session === undefined || !session.active || !predicate(session)) {
        continue
      }

      const channel = session.channel
      if (
        slow !== null &&
        (!channel.isWritable || slow.isTracked(channel)) &&
        !slow.check(channel, this.members.detachChannel)
      ) {
        continue
      }

      encoded ??= this.encodePacket(packet)

      const codec = codecs[index] ?? null
      if (codec === null) {
        channel.writeAndFlush(encoded)
        continue
      }

      const codecClass: unknown = codec.constructor
      if (session.directOutbound === codec) {
        let raw: Uint8Array | string | null
        const cachedRaw = raws === null ? undefined : raws.get(codecClass)
        if (codecClass === lastCodecClass && hasLastRaw) {
          raw = lastRaw
        } else if (cachedRaw !== undefined) {
          raw = cachedRaw
        } else {
          raw = codec.rawFrame(encoded)
          if (lastCodecClass === null) {
            lastCodecClass = codecClass
            lastRaw = raw
            hasLastRaw = true
          } else if (codecClass === lastCodecClass) {
            lastRaw = raw
            hasLastRaw = true
          } else {
            raws ??= new Map<unknown, Uint8Array | string | null>()
            if (hasLastRaw) raws.set(lastCodecClass, lastRaw)
            raws.set(codecClass, raw)
          }
        }

        if (raw !== null) {
          channel.queueOutbound(raw)
          channel.flushDirect()
          continue
        }
      }

      let framed: unknown
      const cached = frames === null ? undefined : frames.get(codecClass)
      if (codecClass === lastCodecClass && lastFramed !== null) {
        framed = lastFramed
      } else if (cached !== undefined) {
        framed = cached
      } else {
        framed = codec.frame(encoded)
        if (lastCodecClass === null) {
          lastCodecClass = codecClass
          lastFramed = framed
        } else if (codecClass === lastCodecClass) {
          lastFramed = framed
        } else {
          frames ??= new Map<unknown, unknown>()
          if (lastFramed !== null) frames.set(lastCodecClass, lastFramed)
          frames.set(codecClass, framed)
        }
      }

      channel.writeAndFlush(framed)
    }

    return encoded
  }

  /**
   * Encodes a packet with the group protocol
   * @param packet what's being sent
   */
  private encodePacket(packet: object): Uint8Array {
    const bytes = this.protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    return bytes
  }
}
