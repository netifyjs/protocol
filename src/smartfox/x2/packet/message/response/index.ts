import type { SfsObject } from '../../../data/object/index.ts'
import type { User } from '../../../entity/user/index.ts'
import { GenericMessageType } from '../../../packet/message/type/index.ts'

/**
 * A chat, moderation, object or buddy message as clients receive it
 * @class
 */
export class GenericMessageResponse {
  /**
   * One of the generic message types
   */
  public readonly type: number

  /**
   * Id of the room it was said in, or null
   */
  public readonly room: number | null

  /**
   * Id of whoever sent it
   */
  public readonly senderId: number

  /**
   * Full data of whoever sent it, or null
   */
  public readonly sender: User | null

  /**
   * Its text
   */
  public readonly message: string

  /**
   * Whatever was attached, or null
   */
  public readonly params: SfsObject | null

  /**
   * @param type one of the generic message types
   * @param room id of the room it was said in, or null
   * @param senderId id of whoever sent it
   * @param sender full data of whoever sent it, or null
   * @param message its text
   * @param params whatever was attached, or null
   */
  private constructor(
    type: number,
    room: number | null,
    senderId: number,
    sender: User | null,
    message: string,
    params: SfsObject | null,
  ) {
    this.type = type
    this.room = room
    this.senderId = senderId
    this.sender = sender
    this.message = message
    this.params = params
  }

  /**
   * A message put together by hand
   * @param type one of the generic message types
   * @param room id of the room it was said in, or null
   * @param senderId id of whoever sent it
   * @param sender full data of whoever sent it, or null
   * @param message its text
   * @param params whatever was attached, or null
   */
  public static of(
    type: number,
    room: number | null,
    senderId: number,
    sender: User | null,
    message: string,
    params: SfsObject | null,
  ): GenericMessageResponse {
    return new GenericMessageResponse(
      type,
      room,
      senderId,
      sender,
      message,
      params,
    )
  }

  /**
   * Something said in a room
   * @param room id of the room it was said in
   * @param senderId id of whoever sent it
   * @param message its text
   * @param params whatever was attached, or null
   */
  public static publicMessage(
    room: number,
    senderId: number,
    message: string,
    params: SfsObject | null = null,
  ): GenericMessageResponse {
    return new GenericMessageResponse(
      GenericMessageType.PUBLIC,
      room,
      senderId,
      null,
      message,
      params,
    )
  }

  /**
   * Something said to one user
   * @param sender full data of whoever sent it
   * @param message its text
   * @param params whatever was attached, or null
   */
  public static privateMessage(
    sender: User,
    message: string,
    params: SfsObject | null = null,
  ): GenericMessageResponse {
    return new GenericMessageResponse(
      GenericMessageType.PRIVATE,
      null,
      sender.id,
      sender,
      message,
      params,
    )
  }

  /**
   * A notice from a moderator
   * @param sender full data of whoever sent it
   * @param message its text
   * @param params whatever was attached, or null
   */
  public static moderatorMessage(
    sender: User,
    message: string,
    params: SfsObject | null = null,
  ): GenericMessageResponse {
    return new GenericMessageResponse(
      GenericMessageType.MODERATOR,
      null,
      sender.id,
      sender,
      message,
      params,
    )
  }

  /**
   * A notice from an administrator
   * @param sender full data of whoever sent it
   * @param message its text
   * @param params whatever was attached, or null
   */
  public static adminMessage(
    sender: User,
    message: string,
    params: SfsObject | null = null,
  ): GenericMessageResponse {
    return new GenericMessageResponse(
      GenericMessageType.ADMIN,
      null,
      sender.id,
      sender,
      message,
      params,
    )
  }

  /**
   * An object passed between users in a room
   * @param senderId id of whoever sent it
   * @param params whatever was attached
   */
  public static objectMessage(
    senderId: number,
    params: SfsObject,
  ): GenericMessageResponse {
    return new GenericMessageResponse(
      GenericMessageType.OBJECT,
      null,
      senderId,
      null,
      '',
      params,
    )
  }

  /**
   * Something said to a buddy
   * @param senderId id of whoever sent it
   * @param message its text
   * @param params whatever was attached, or null
   */
  public static buddyMessage(
    senderId: number,
    message: string,
    params: SfsObject | null = null,
  ): GenericMessageResponse {
    return new GenericMessageResponse(
      GenericMessageType.BUDDY,
      null,
      senderId,
      null,
      message,
      params,
    )
  }
}
