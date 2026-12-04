import { on } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import { ModeratorMessage } from '../../packet/chat/moderator/message/index.ts'
import { ModeratorMessageRequest } from '../../packet/chat/moderator/request/index.ts'
import { PrivateMessage } from '../../packet/chat/private/message/index.ts'
import { PrivateMessageRequest } from '../../packet/chat/private/request/index.ts'
import { PublicMessage } from '../../packet/chat/public/message/index.ts'
import { PublicMessageRequest } from '../../packet/chat/public/request/index.ts'
import { DataObjectGroupRequest } from '../../packet/data/group/index.ts'
import { DataObject } from '../../packet/data/message/index.ts'
import { DataObjectRequest } from '../../packet/data/request/index.ts'
import type { User } from '../../user/index.ts'
import { Zone } from '../../zone/index.ts'

/**
 * Chat lines and data objects between users
 * @class
 */
export class ChatHandler {
  /**
   * Repeats a chat line to its room
   * @param session the connection
   * @param packet the line and its room
   */
  @on<PublicMessageRequest>(PublicMessageRequest)
  public speak(
    session: Session<User>,
    packet: PublicMessageRequest,
  ): void | Promise<void> {
    const zone = Zone.holding(session)
    const user = session.user
    if (zone === null || user === null) return
    if (!zone.inside(user, packet.room)) return

    const text = this.speech(zone, user, packet.text)
    if (text instanceof Promise) return this.spoken(zone, user, packet, text)
    if (text === null) return

    zone.tell(packet.room, PublicMessage.of(packet.room, user.id, text))
  }

  /**
   * Passes a chat line to one user and back to its sender
   * @param session the connection
   * @param packet the line and who it's for
   */
  @on<PrivateMessageRequest>(PrivateMessageRequest)
  public whisper(
    session: Session<User>,
    packet: PrivateMessageRequest,
  ): void | Promise<void> {
    const zone = Zone.holding(session)
    const user = session.user
    if (zone === null || user === null) return

    const text = this.speech(zone, user, packet.text)
    if (text instanceof Promise) {
      return this.whispered(zone, session, user, packet, text)
    }

    if (text === null) return

    this.pass(zone, session, user, packet, text)
  }

  /**
   * Sends a moderator's line to a user, a room or everyone
   * @param session the connection
   * @param packet the line and where it goes
   */
  @on<ModeratorMessageRequest>(ModeratorMessageRequest)
  public moderate(
    session: Session<User>,
    packet: ModeratorMessageRequest,
  ): void {
    const zone = Zone.holding(session)
    const user = session.user
    if (zone === null || !user?.moderator) return

    const message = ModeratorMessage.of(packet.room, user.id, packet.text)
    switch (packet.scope) {
      case 'user':
        zone.send(packet.target, message)
        break
      case 'room':
        zone.tell(packet.target, message)
        break
      case 'zone':
        zone.announce(message)
        break
    }
  }

  /**
   * Passes a data object to the rest of a room
   * @param session the connection
   * @param packet the object and its room
   */
  @on<DataObjectRequest>(DataObjectRequest)
  public share(session: Session<User>, packet: DataObjectRequest): void {
    const zone = Zone.holding(session)
    const user = session.user
    if (zone === null || user === null) return
    if (!zone.inside(user, packet.room)) return

    zone.tell(
      packet.room,
      DataObject.of(packet.room, user.id, packet.data),
      session.channel,
    )
  }

  /**
   * Passes a data object to the users it names
   * @param session the connection
   * @param packet the object and who it's for
   */
  @on<DataObjectGroupRequest>(DataObjectGroupRequest)
  public hand(session: Session<User>, packet: DataObjectGroupRequest): void {
    const zone = Zone.holding(session)
    const user = session.user
    if (zone === null || user === null) return
    if (!zone.inside(user, packet.room)) return

    const message = DataObject.of(packet.room, user.id, packet.data)
    for (const recipient of packet.recipients) {
      zone.send(recipient, message)
    }
  }

  /**
   * A chat line ready to send, or null
   * @param zone where it was said
   * @param user who wrote it
   * @param text what they wrote
   */
  protected speech(
    zone: Zone,
    user: User,
    text: string,
  ): string | null | Promise<string | null> {
    const flood = zone.flood
    if (flood?.floods(user.id, text) === true) {
      return zone.discipline(user, flood.escalation).then((): null => null)
    }

    if (text.length > zone.limits.messageLength) return null

    const filter = zone.filter
    if (filter === null) return text

    const escalation = filter.escalation
    if (escalation !== null && filter.has(text)) {
      return zone
        .discipline(user, escalation)
        .then((): string | null => filter.clean(text))
    }

    return filter.clean(text)
  }

  /**
   * Repeats a chat line to its room once it's been checked
   * @param zone where it was said
   * @param user who wrote it
   * @param packet the line and its room
   * @param checking the line ready to send, or null
   */
  private async spoken(
    zone: Zone,
    user: User,
    packet: PublicMessageRequest,
    checking: Promise<string | null>,
  ): Promise<void> {
    const text = await checking
    if (text === null) return

    zone.tell(packet.room, PublicMessage.of(packet.room, user.id, text))
  }

  /**
   * Passes a chat line on once it's been checked
   * @param zone where it was said
   * @param session the sender's connection
   * @param user who wrote it
   * @param packet the line and who it's for
   * @param checking the line ready to send, or null
   */
  private async whispered(
    zone: Zone,
    session: Session<User>,
    user: User,
    packet: PrivateMessageRequest,
    checking: Promise<string | null>,
  ): Promise<void> {
    const text = await checking
    if (text === null) return

    this.pass(zone, session, user, packet, text)
  }

  /**
   * Sends a checked chat line to its recipient and back to its sender
   * @param zone where it was said
   * @param session the sender's connection
   * @param user who wrote it
   * @param packet the line and who it's for
   * @param text the line ready to send
   */
  private pass(
    zone: Zone,
    session: Session<User>,
    user: User,
    packet: PrivateMessageRequest,
    text: string,
  ): void {
    const message = PrivateMessage.of(packet.room, user.id, text)
    if (!zone.send(packet.recipient, message)) return
    if (packet.recipient !== user.id) session.send(message)
  }
}
