import { EncoderError } from '@netifyjs/netify'

import type { Session } from '../../dispatch/session/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import type { GroupMembers } from '../members/index.ts'

/**
 * Broadcasts shared wire bytes to stream members
 * @class
 */
export class StreamSender<U = unknown> {
  /**
   * Turns packets into bytes
   */
  private readonly protocol: Protocol

  /**
   * Group membership and cached channel lists
   */
  private readonly members: GroupMembers<U>

  /**
   * @param protocol turns packets into bytes
   * @param members group membership and cached channel lists
   */
  public constructor(protocol: Protocol, members: GroupMembers<U>) {
    this.protocol = protocol
    this.members = members
  }

  /**
   * Sends pre-encoded wire bytes to stream members
   * @param bytes pre-encoded stream bytes
   * @param except a member to leave out, or null
   */
  public sendBytes(bytes: Uint8Array, except: Session<U> | null): number {
    const channels = this.members.streamChannels()
    const slow = this.members.slow
    if (slow === null) {
      if (except === null) {
        for (const channel of channels) channel.sendShared(bytes)
        return channels.length
      }

      const skipped = except.channel
      let count = 0
      for (const channel of channels) {
        if (channel === skipped) continue

        channel.sendShared(bytes)
        count += 1
      }

      return count
    }

    const skipped = except?.channel ?? null
    let count = 0
    for (const channel of channels) {
      if (channel === skipped) continue
      if (
        (!channel.isWritable || slow.isTracked(channel)) &&
        !slow.check(channel, this.members.detachChannel)
      ) {
        continue
      }

      channel.sendShared(bytes)
      count += 1
    }

    return count
  }

  /**
   * Lazily encodes a packet once for writable stream members
   * @param packet what everyone hears
   * @param except a member to leave out, or null
   */
  public sendPacket(packet: object, except: Session<U> | null): number {
    const slow = this.members.slow
    if (slow === null) {
      return this.sendBytes(this.encodePacket(packet), except)
    }

    const channels = this.members.streamChannels()
    const skipped = except?.channel ?? null
    let bytes: Uint8Array | null = null
    let count = 0

    for (const channel of channels) {
      if (channel === skipped) continue
      if (
        (!channel.isWritable || slow.isTracked(channel)) &&
        !slow.check(channel, this.members.detachChannel)
      ) {
        continue
      }

      bytes ??= this.encodePacket(packet)
      channel.sendShared(bytes)
      count += 1
    }

    return count
  }

  /**
   * Lazily encodes and sends a packet to matching stream members
   * @param packet what matching members hear
   * @param bytes already encoded wire bytes, or null
   * @param predicate chooses which members receive the packet
   */
  public sendWhere(
    packet: object,
    bytes: Uint8Array | null,
    predicate: (session: Session<U>) => boolean,
  ): Uint8Array | null {
    const slow = this.members.slow
    let encoded = bytes

    for (const session of this.members.streamSessions()) {
      if (!session.active || !predicate(session)) continue
      if (
        slow !== null &&
        (!session.channel.isWritable || slow.isTracked(session.channel)) &&
        !slow.check(session.channel, this.members.detachChannel)
      ) {
        continue
      }

      encoded ??= this.encodePacket(packet)
      session.channel.sendShared(encoded)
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
