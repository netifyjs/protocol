import { EncoderError } from '@netifyjs/netify'

import type { Session } from '../../dispatch/session/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import type { GroupMembers } from '../members/index.ts'

/**
 * Encodes once for framed-only groups, using direct codec frames where available
 * @class
 */
export class DirectSender<U = unknown> {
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
   * Encodes once for a framed-only group and delivers raw payloads where possible
   * @param packet what everyone hears
   * @param except a member to leave out, or null
   */
  public sendPacket(packet: object, except: Session<U> | null): number {
    const list = this.members.messageSessions()
    if (list.length === 0 || (list.length === 1 && list[0] === except)) {
      return 0
    }

    const codecs = this.members.messageCodecList()
    const slow = this.members.slow
    const uniform = this.members.uniformDirectCodec()

    if (uniform !== null) {
      let framed: unknown = null
      let hasFramed = false
      let count = 0

      if (slow === null) {
        const raw = uniform.encodeRaw(packet)
        if (raw === null) throw new EncoderError('Packet is unknown')

        for (let index = 0; index < list.length; index++) {
          const session = list[index]
          if (session === undefined || session === except) continue

          const channel = session.channel
          if (session.directOutbound === codecs[index]) {
            channel.queueOutbound(raw)
            channel.flushDirect()
          } else {
            if (!hasFramed) {
              framed = uniform.frameRaw(raw)
              hasFramed = true
            }

            channel.writeAndFlush(framed)
          }

          count += 1
        }

        return count
      }

      let raw: Uint8Array | string | null = null
      for (let index = 0; index < list.length; index++) {
        const session = list[index]
        if (session === undefined || session === except) continue

        const channel = session.channel
        if (
          (!channel.isWritable || slow.isTracked(channel)) &&
          !slow.check(channel, this.members.detachChannel)
        ) {
          continue
        }

        if (raw === null) {
          const encoded = uniform.encodeRaw(packet)
          if (encoded === null) throw new EncoderError('Packet is unknown')

          raw = encoded
        }

        if (session.directOutbound === codecs[index]) {
          channel.queueOutbound(raw)
          channel.flushDirect()
        } else {
          if (!hasFramed) {
            framed = uniform.frameRaw(raw)
            hasFramed = true
          }

          channel.writeAndFlush(framed)
        }

        count += 1
      }

      return count
    }

    let bytes: Uint8Array | null = null
    let lastCodecClass: unknown = null
    let lastRaw: Uint8Array | string | null = null
    let lastFramed: unknown = null
    let raws: Map<unknown, Uint8Array | string> | null = null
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
        bytes ??= this.encodePacket(packet)

        channel.writeAndFlush(bytes)
        count += 1
        continue
      }

      const codecClass: unknown = codec.constructor
      if (codec.directFrame() && codec.protocol === this.protocol) {
        let raw: Uint8Array | string
        const cachedRaw = raws === null ? undefined : raws.get(codecClass)
        if (codecClass === lastCodecClass && lastRaw !== null) {
          raw = lastRaw
        } else if (cachedRaw !== undefined) {
          raw = cachedRaw
        } else {
          const encoded = codec.encodeRaw(packet)
          if (encoded === null) throw new EncoderError('Packet is unknown')

          raw = encoded
          if (lastCodecClass === null) {
            lastCodecClass = codecClass
            lastRaw = raw
          } else if (codecClass === lastCodecClass) {
            lastRaw = raw
          } else {
            raws ??= new Map<unknown, Uint8Array | string>()
            if (lastRaw !== null) raws.set(lastCodecClass, lastRaw)
            raws.set(codecClass, raw)
          }
        }

        if (session.directOutbound === codec) {
          channel.queueOutbound(raw)
          channel.flushDirect()
          count += 1
          continue
        }

        let framed: unknown
        const cachedFrame = frames === null ? undefined : frames.get(codecClass)
        if (codecClass === lastCodecClass && lastFramed !== null) {
          framed = lastFramed
        } else if (cachedFrame !== undefined) {
          framed = cachedFrame
        } else {
          framed = codec.frameRaw(raw)
          if (codecClass === lastCodecClass) {
            lastFramed = framed
          } else {
            frames ??= new Map<unknown, unknown>()
            if (lastFramed !== null) frames.set(lastCodecClass, lastFramed)
            frames.set(codecClass, framed)
          }
        }

        channel.writeAndFlush(framed)
        count += 1
        continue
      }

      bytes ??= this.encodePacket(packet)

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
   * Lazily encodes once for matching members of a framed-only group
   * @param packet what matching members hear
   * @param predicate chooses which members receive the packet
   */
  public sendPacketWhere(
    packet: object,
    predicate: (session: Session<U>) => boolean,
  ): void {
    const list = this.members.messageSessions()
    const codecs = this.members.messageCodecList()
    const slow = this.members.slow
    let bytes: Uint8Array | null = null
    let lastCodecClass: unknown = null
    let lastRaw: Uint8Array | string | null = null
    let lastFramed: unknown = null
    let raws: Map<unknown, Uint8Array | string> | null = null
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

      const codec = codecs[index] ?? null
      if (codec === null) {
        bytes ??= this.encodePacket(packet)

        channel.writeAndFlush(bytes)
        continue
      }

      const codecClass: unknown = codec.constructor
      if (codec.directFrame() && codec.protocol === this.protocol) {
        let raw: Uint8Array | string
        const cachedRaw = raws === null ? undefined : raws.get(codecClass)
        if (codecClass === lastCodecClass && lastRaw !== null) {
          raw = lastRaw
        } else if (cachedRaw !== undefined) {
          raw = cachedRaw
        } else {
          const encoded = codec.encodeRaw(packet)
          if (encoded === null) throw new EncoderError('Packet is unknown')

          raw = encoded
          if (lastCodecClass === null) {
            lastCodecClass = codecClass
            lastRaw = raw
          } else if (codecClass === lastCodecClass) {
            lastRaw = raw
          } else {
            raws ??= new Map<unknown, Uint8Array | string>()
            if (lastRaw !== null) raws.set(lastCodecClass, lastRaw)
            raws.set(codecClass, raw)
          }
        }

        if (session.directOutbound === codec) {
          channel.queueOutbound(raw)
          channel.flushDirect()
          continue
        }

        let framed: unknown
        const cachedFrame = frames === null ? undefined : frames.get(codecClass)
        if (codecClass === lastCodecClass && lastFramed !== null) {
          framed = lastFramed
        } else if (cachedFrame !== undefined) {
          framed = cachedFrame
        } else {
          framed = codec.frameRaw(raw)
          if (codecClass === lastCodecClass) {
            lastFramed = framed
          } else {
            frames ??= new Map<unknown, unknown>()
            if (lastFramed !== null) frames.set(lastCodecClass, lastFramed)
            frames.set(codecClass, framed)
          }
        }

        channel.writeAndFlush(framed)
        continue
      }

      bytes ??= this.encodePacket(packet)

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
    }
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
