import type { SfsObject } from '../../../data/object/index.ts'
import {
  GenericMessageType,
  type MessageRecipient,
} from '../../../packet/message/type/index.ts'

/**
 * Chat, notices and bare data, told apart by a type
 * @class
 */
export class GenericMessageRequest {
  /**
   * Which kind of message it is, -1 if missing
   */
  public readonly type: number

  /**
   * The text, empty for bare data
   */
  public readonly message: string

  /**
   * Data sent along, or null
   */
  public readonly params: SfsObject | null

  /**
   * Id of the room it is for, or null
   */
  public readonly room: number | null

  /**
   * Id the sender gives for itself, or null
   */
  public readonly user: number | null

  /**
   * Who it goes to, or null
   */
  public readonly recipient: MessageRecipient | null

  /**
   * How the recipient is named, or null
   */
  public readonly recipientMode: number | null

  /**
   * @param type which kind of message it is, -1 if missing
   * @param message the text, empty for bare data
   * @param params data sent along, or null
   * @param room id of the room it is for, or null
   * @param user id the sender gives for itself, or null
   * @param recipient who it goes to, or null
   * @param recipientMode how the recipient is named, or null
   */
  private constructor(
    type: number,
    message: string,
    params: SfsObject | null,
    room: number | null,
    user: number | null,
    recipient: MessageRecipient | null,
    recipientMode: number | null,
  ) {
    this.type = type
    this.message = message
    this.params = params
    this.room = room
    this.user = user
    this.recipient = recipient
    this.recipientMode = recipientMode
  }

  /**
   * A message of any kind
   * @param type which kind of message it is, -1 if missing
   * @param message the text, empty for bare data
   * @param params data sent along, or null
   * @param room id of the room it is for, or null
   * @param user id the sender gives for itself, or null
   * @param recipient who it goes to, or null
   * @param recipientMode how the recipient is named, or null
   */
  public static of(
    type: number,
    message: string,
    params: SfsObject | null = null,
    room: number | null = null,
    user: number | null = null,
    recipient: MessageRecipient | null = null,
    recipientMode: number | null = null,
  ): GenericMessageRequest {
    return new GenericMessageRequest(
      type,
      message,
      params,
      room,
      user,
      recipient,
      recipientMode,
    )
  }

  /**
   * Chat for everyone in a room
   * @param message the text
   * @param room id of the room it is for
   * @param user id of the sender
   * @param params data sent along, or null
   */
  public static publicMessage(
    message: string,
    room: number,
    user: number,
    params: SfsObject | null = null,
  ): GenericMessageRequest {
    return new GenericMessageRequest(
      GenericMessageType.PUBLIC,
      message,
      params,
      room,
      user,
      null,
      null,
    )
  }

  /**
   * Chat for one user
   * @param message the text
   * @param recipient id of the user it goes to
   * @param params data sent along, or null
   */
  public static privateMessage(
    message: string,
    recipient: number,
    params: SfsObject | null = null,
  ): GenericMessageRequest {
    return new GenericMessageRequest(
      GenericMessageType.PRIVATE,
      message,
      params,
      null,
      null,
      recipient,
      null,
    )
  }

  /**
   * A notice from a moderator
   * @param message the text
   * @param recipientMode how the recipient is named
   * @param recipient user id, room id or group name, or null for the zone
   * @param params data sent along, or null
   */
  public static moderatorMessage(
    message: string,
    recipientMode: number,
    recipient: number | string | null = null,
    params: SfsObject | null = null,
  ): GenericMessageRequest {
    return new GenericMessageRequest(
      GenericMessageType.MODERATOR,
      message,
      params,
      null,
      null,
      recipient,
      recipientMode,
    )
  }

  /**
   * A notice from an administrator
   * @param message the text
   * @param recipientMode how the recipient is named
   * @param recipient user id, room id or group name, or null for the zone
   * @param params data sent along, or null
   */
  public static adminMessage(
    message: string,
    recipientMode: number,
    recipient: number | string | null = null,
    params: SfsObject | null = null,
  ): GenericMessageRequest {
    return new GenericMessageRequest(
      GenericMessageType.ADMIN,
      message,
      params,
      null,
      null,
      recipient,
      recipientMode,
    )
  }

  /**
   * Bare data for the users of a room
   * @param object the data
   * @param room id of the room it is for
   * @param recipients ids of the users it goes to, empty for all
   */
  public static objectMessage(
    object: SfsObject,
    room: number,
    recipients: readonly number[] = [],
  ): GenericMessageRequest {
    return new GenericMessageRequest(
      GenericMessageType.OBJECT,
      '',
      object,
      room,
      null,
      recipients.length > 0 ? [...new Set<number>(recipients)] : null,
      null,
    )
  }

  /**
   * Chat for one buddy
   * @param message the text
   * @param buddy id of the buddy it goes to
   * @param params data sent along, or null
   */
  public static buddyMessage(
    message: string,
    buddy: number,
    params: SfsObject | null = null,
  ): GenericMessageRequest {
    return new GenericMessageRequest(
      GenericMessageType.BUDDY,
      message,
      params,
      null,
      null,
      buddy,
      null,
    )
  }
}
