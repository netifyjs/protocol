import { EncoderError } from '@netifyjs/netify'

import type { Session } from '../../../dispatch/session/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import type { GroupMembers } from '../members/index.ts'
import type { GroupPayload } from '../payload/index.ts'

/**
 * Sends to members on byte streams
 * @class
 */
export class StreamSender<U = unknown> {
  /**
   * Who's in the group
   */
  private readonly members: GroupMembers<U>

  /**
   * @param members who's in the group
   */
  public constructor(members: GroupMembers<U>) {
    this.members = members
  }

  /**
   * Encodes a packet once and sends it to every stream member without a payload wrapper
   * @param protocol turns the packet into bytes
   * @param packet what everyone hears
   * @param except a member to leave out, or null
   */
  public broadcast(
    protocol: Protocol,
    packet: object,
    except: Session<U> | null,
  ): number {
    const channels = this.members.streamChannels()
    const skipped = except?.channel ?? null
    if (channels.length === 1 && channels[0] === skipped) return 0

    const bytes = protocol.encode(packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    let count = 0
    for (const channel of channels) {
      if (channel === skipped) continue

      channel.sendShared(bytes)
      count += 1
    }

    return count
  }

  /**
   * Sends to every member and counts them
   * @param payload what everyone hears
   * @param except a member to leave out, or null
   */
  public send(payload: GroupPayload, except: Session<U> | null): number {
    const channels = this.members.streamChannels()
    const skipped = except?.channel ?? null
    let count = 0

    if (this.members.slow === null) {
      const bytes = payload.bytes
      for (const channel of channels) {
        if (channel === skipped) continue

        channel.sendShared(bytes)
        count += 1
      }

      return count
    }

    for (const channel of channels) {
      if (channel === skipped || !this.members.admits(channel)) continue

      channel.sendShared(payload.bytes)
      count += 1
    }

    return count
  }

  /**
   * Sends to the members a predicate picks
   * @param payload what they hear
   * @param predicate chooses who receives it
   */
  public sendWhere(
    payload: GroupPayload,
    predicate: (session: Session<U>) => boolean,
  ): void {
    const guarded = this.members.slow !== null
    let bytes: Uint8Array | null = null

    for (const session of this.members.streamSessions()) {
      if (!session.active || !predicate(session)) continue
      if (guarded && !this.members.admits(session.channel)) continue

      bytes ??= payload.bytes
      session.channel.sendShared(bytes)
    }
  }
}
