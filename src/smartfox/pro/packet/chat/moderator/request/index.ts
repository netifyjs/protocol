/**
 * Who a moderator message reaches
 */
export type ModeratorScope = 'user' | 'room' | 'zone'

/**
 * A moderator addressing a user, a room or the zone
 * @class
 */
export class ModeratorMessageRequest {
  /**
   * Room the moderator is in
   */
  public readonly room: number

  /**
   * Who it reaches
   */
  public readonly scope: ModeratorScope

  /**
   * User or room id, -1 for the zone
   */
  public readonly target: number

  /**
   * What was said
   */
  public readonly text: string

  /**
   * @param room room the moderator is in
   * @param scope who it reaches
   * @param target user or room id
   * @param text what to say
   */
  private constructor(
    room: number,
    scope: ModeratorScope,
    target: number,
    text: string,
  ) {
    this.room = room
    this.scope = scope
    this.target = target
    this.text = text
  }

  /**
   * A moderator message
   * @param room room the moderator is in
   * @param scope who it reaches
   * @param target user or room id
   * @param text what to say
   */
  public static of(
    room: number,
    scope: ModeratorScope,
    target: number,
    text: string,
  ): ModeratorMessageRequest {
    return new ModeratorMessageRequest(room, scope, target, text)
  }
}
