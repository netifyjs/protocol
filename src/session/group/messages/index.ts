import type { Session } from '../../../dispatch/session/index.ts'
import type { PacketCodec } from '../../../protocol/codec/index.ts'
import type { GroupMembers } from '../members/index.ts'
import type { GroupPayload } from '../payload/index.ts'

/**
 * Sends to members that take whole messages
 * @class
 */
export class MessageSender<U = unknown> {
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
   * Sends to every member and counts them
   * @param payload what everyone hears
   * @param except a member to leave out, or null
   */
  public send(payload: GroupPayload, except: Session<U> | null): number {
    const codec = this.members.messageCodecList()[0] ?? null
    if (codec !== null && this.members.uniform && this.members.slow === null) {
      const raw = payload.raw(codec)
      if (raw !== null) return this.broadcast(payload, raw, codec, except)
    }

    return this.deliver(payload, except, null)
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
    this.deliver(payload, null, predicate)
  }

  /**
   * Sends one raw payload to members who all share a codec class
   * @param payload what everyone hears
   * @param raw payload as they get it
   * @param codec any member's codec
   * @param except a member to leave out, or null
   */
  private broadcast(
    payload: GroupPayload,
    raw: Uint8Array | string,
    codec: PacketCodec,
    except: Session<U> | null,
  ): number {
    const list = this.members.messageSessions()
    const codecs = this.members.messageCodecList()
    let count = 0

    for (let index = 0; index < list.length; index++) {
      const session = list[index]
      if (session === undefined || session === except) continue

      const channel = session.channel
      if (session.directOutbound === codecs[index]) {
        channel.queueOutbound(raw)
        channel.flushDirect()
      } else {
        channel.writeAndFlush(payload.frame(codec))
      }

      count += 1
    }

    return count
  }

  /**
   * Hands each member the raw payload or frame its codec wants
   * @param payload what they hear
   * @param except a member to leave out, or null
   * @param predicate chooses who receives it, or null
   */
  private deliver(
    payload: GroupPayload,
    except: Session<U> | null,
    predicate: ((session: Session<U>) => boolean) | null,
  ): number {
    const list = this.members.messageSessions()
    const codecs = this.members.messageCodecList()
    const guarded = this.members.slow !== null
    const uniform = this.members.uniform
    let raw: Uint8Array | string | null = null
    let count = 0

    for (let index = 0; index < list.length; index++) {
      const session = list[index]
      if (session === undefined || session === except) continue
      if (predicate !== null && (!session.active || !predicate(session))) {
        continue
      }

      const channel = session.channel
      if (guarded && !this.members.admits(channel)) continue

      count += 1
      const codec = codecs[index] ?? null
      if (codec === null) {
        channel.writeAndFlush(payload.bytes)
        continue
      }

      if (session.directOutbound === codec) {
        if (raw === null || !uniform) raw = payload.raw(codec)
        if (raw !== null) {
          channel.queueOutbound(raw)
          channel.flushDirect()
          continue
        }
      }

      channel.writeAndFlush(payload.frame(codec))
    }

    return count
  }
}
