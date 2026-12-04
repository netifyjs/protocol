/**
 * A client asking to enter a room
 * @class
 */
export class JoinRoomRequest {
  /**
   * Room the client is in now, -1 for none
   */
  public readonly from: number

  /**
   * Room it wants to enter
   */
  public readonly room: number

  /**
   * Password for the room, empty for none
   */
  public readonly password: string

  /**
   * Whether it's joining to watch
   */
  public readonly spectator: boolean

  /**
   * Whether it leaves its current room
   */
  public readonly leave: boolean

  /**
   * Room to leave, -1 for none
   */
  public readonly old: number

  /**
   * @param from room the client is in now
   * @param room room to enter
   * @param password password for the room
   * @param spectator whether to join as a spectator
   * @param leave whether to leave the current room
   * @param old room to leave
   */
  private constructor(
    from: number,
    room: number,
    password: string,
    spectator: boolean,
    leave: boolean,
    old: number,
  ) {
    this.from = from
    this.room = room
    this.password = password
    this.spectator = spectator
    this.leave = leave
    this.old = old
  }

  /**
   * A join
   * @param from room the client is in now
   * @param room room to enter
   * @param password password for the room
   * @param spectator whether to join as a spectator
   * @param leave whether to leave the current room
   * @param old room to leave
   */
  public static of(
    from: number,
    room: number,
    password: string,
    spectator: boolean,
    leave: boolean,
    old: number,
  ): JoinRoomRequest {
    return new JoinRoomRequest(from, room, password, spectator, leave, old)
  }
}
