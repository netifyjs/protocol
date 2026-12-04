import type { SfsObject } from '../../../../data/object/index.ts'

/**
 * Invites users into a room the sender is in
 * @class
 */
export class JoinRoomInvitationRequest {
  /**
   * Id of the room, -1 if missing
   */
  public readonly room: number

  /**
   * Names of the users invited
   */
  public readonly invited: readonly string[]

  /**
   * Data sent with the invitation, or null
   */
  public readonly params: SfsObject | null

  /**
   * How long the invitation stays open
   */
  public readonly expirySeconds: number

  /**
   * Whether they would join as spectators
   */
  public readonly spectator: boolean

  /**
   * @param room id of the room, -1 if missing
   * @param invited names of the users invited
   * @param params data sent with the invitation, or null
   * @param expirySeconds how long the invitation stays open
   * @param spectator whether they would join as spectators
   */
  private constructor(
    room: number,
    invited: readonly string[],
    params: SfsObject | null,
    expirySeconds: number,
    spectator: boolean,
  ) {
    this.room = room
    this.invited = invited
    this.params = params
    this.expirySeconds = expirySeconds
    this.spectator = spectator
  }

  /**
   * An invitation into a room
   * @param room id of the room, -1 if missing
   * @param invited names of the users invited
   * @param params data sent with the invitation, or null
   * @param expirySeconds how long the invitation stays open
   * @param spectator whether they would join as spectators
   */
  public static of(
    room: number,
    invited: readonly string[],
    params: SfsObject | null = null,
    expirySeconds = 30,
    spectator = false,
  ): JoinRoomInvitationRequest {
    return new JoinRoomInvitationRequest(
      room,
      invited,
      params,
      expirySeconds,
      spectator,
    )
  }
}
