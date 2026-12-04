import { on } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import { SfsObject } from '../../data/object/index.ts'
import type { Member } from '../../member/index.ts'
import { GenericMessageRequest } from '../../packet/message/request/index.ts'
import {
  GenericMessageType,
  MessageRecipientMode,
} from '../../packet/message/type/index.ts'
import {
  BanMode,
  BanUserRequest,
} from '../../packet/moderation/ban/request/index.ts'
import { KickUserRequest } from '../../packet/moderation/kick/request/index.ts'
import type { Zone } from '../../zone/index.ts'
import type { Zones } from '../../zones/index.ts'

/**
 * Messages, kicks and bans
 * @class
 */
export class ChatHandler {
  /**
   * What each message type is called in privilege and flood settings
   */
  private static readonly names: readonly string[] = [
    'PublicMessage',
    'PrivateMessage',
    'ModeratorMessage',
    'AdminMessage',
    'ObjectMessage',
    'BuddyMessage',
  ]

  /**
   * Every zone of the server
   */
  private readonly zones: Zones

  /**
   * @param zones every zone of the server
   */
  public constructor(zones: Zones) {
    this.zones = zones
  }

  /**
   * Passes on a message of any type
   * @param session the connection
   * @param packet the message and who it's for
   */
  @on<GenericMessageRequest>(GenericMessageRequest)
  public message(
    session: Session<Member>,
    packet: GenericMessageRequest,
  ): void {
    const name = ChatHandler.names[packet.type]
    const caller = name === undefined ? null : this.zones.admit(session, name)
    if (caller === null) return

    const { member, zone } = caller
    switch (packet.type) {
      case GenericMessageType.PUBLIC:
        this.speak(zone, member, packet)
        break
      case GenericMessageType.PRIVATE:
        this.whisper(zone, member, packet)
        break
      case GenericMessageType.MODERATOR:
        zone.chat.moderatorMessage(
          member,
          packet.recipientMode ?? MessageRecipientMode.TO_ZONE,
          packet.recipient,
          packet.message,
          packet.params,
        )
        break
      case GenericMessageType.ADMIN:
        zone.chat.adminMessage(
          member,
          packet.recipientMode ?? MessageRecipientMode.TO_ZONE,
          packet.recipient,
          packet.message,
          packet.params,
        )
        break
      case GenericMessageType.OBJECT:
        this.share(zone, member, packet)
        break
      default:
        this.nudge(zone, member, packet)
    }
  }

  /**
   * Warns a user and throws them out
   * @param session the connection
   * @param packet who, why and how soon
   */
  @on<KickUserRequest>(KickUserRequest)
  public kick(session: Session<Member>, packet: KickUserRequest): void {
    const caller = this.zones.admit(session, 'KickUser')
    if (caller === null) return

    const target = caller.zone.find(packet.user)
    if (target === null) return

    caller.zone.kick(target, packet.message, packet.delaySeconds, caller.member)
  }

  /**
   * Warns a user, throws them out and keeps them out
   * @param session the connection
   * @param packet who, why, how soon and for how long
   */
  @on<BanUserRequest>(BanUserRequest)
  public async ban(
    session: Session<Member>,
    packet: BanUserRequest,
  ): Promise<void> {
    const caller = this.zones.admit(session, 'BanUser')
    if (caller === null) return

    const target = caller.zone.find(packet.user)
    if (target === null) return

    await caller.zone.ban(
      target,
      packet.message,
      packet.mode === BanMode.BY_ADDRESS ? BanMode.BY_ADDRESS : BanMode.BY_NAME,
      packet.delaySeconds,
      packet.durationHours * 60,
      caller.member,
    )
  }

  /**
   * Shows a room what a user said
   * @param zone the user's zone
   * @param member who's talking
   * @param packet the message
   */
  private speak(
    zone: Zone,
    member: Member,
    packet: GenericMessageRequest,
  ): void {
    const id = packet.room ?? member.lastJoined
    const hall = id === null ? null : zone.hall(id)
    if (hall === null) return

    zone.chat.publicMessage(member, hall, packet.message, packet.params)
  }

  /**
   * Passes a message to one user
   * @param zone the user's zone
   * @param member who's talking
   * @param packet the message
   */
  private whisper(
    zone: Zone,
    member: Member,
    packet: GenericMessageRequest,
  ): void {
    const recipient =
      typeof packet.recipient === 'number' ? zone.find(packet.recipient) : null
    if (recipient === null) return

    zone.chat.privateMessage(member, recipient, packet.message, packet.params)
  }

  /**
   * Passes an object to others in a room
   * @param zone the user's zone
   * @param member who's sending it
   * @param packet the object and who it's for
   */
  private share(
    zone: Zone,
    member: Member,
    packet: GenericMessageRequest,
  ): void {
    const id = packet.room ?? member.lastJoined
    const hall = id === null ? null : zone.hall(id)
    if (hall === null) return

    zone.chat.objectMessage(
      member,
      hall,
      packet.params ?? SfsObject.of(),
      Array.isArray(packet.recipient) ? packet.recipient : [],
    )
  }

  /**
   * Passes a message to a buddy
   * @param zone the user's zone
   * @param member who's talking
   * @param packet the message
   */
  private nudge(
    zone: Zone,
    member: Member,
    packet: GenericMessageRequest,
  ): void {
    const recipient =
      typeof packet.recipient === 'number' ? zone.find(packet.recipient) : null
    if (recipient === null) return

    zone.buddies.message(member, recipient, packet.message, packet.params)
  }
}
