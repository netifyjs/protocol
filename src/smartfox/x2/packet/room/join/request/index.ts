/**
 * Asks to enter a room
 * @class
 */
export class JoinRoomRequest {
  /**
   * Id of the room to join, or null
   */
  public readonly id: number | null

  /**
   * Name of the room to join, or null
   */
  public readonly name: string | null

  /**
   * Password for the room, or null
   */
  public readonly password: string | null

  /**
   * Id of the room to leave, or null
   */
  public readonly roomToLeave: number | null

  /**
   * Whether to join as a spectator
   */
  public readonly spectator: boolean

  /**
   * @param id id of the room to join, or null
   * @param name name of the room to join, or null
   * @param password password for the room, or null
   * @param roomToLeave id of the room to leave, or null
   * @param spectator whether to join as a spectator
   */
  private constructor(
    id: number | null,
    name: string | null,
    password: string | null,
    roomToLeave: number | null,
    spectator: boolean,
  ) {
    this.id = id
    this.name = name
    this.password = password
    this.roomToLeave = roomToLeave
    this.spectator = spectator
  }

  /**
   * A join by id or by name
   * @param id id of the room to join, or null
   * @param name name of the room to join, or null
   * @param password password for the room, or null
   * @param roomToLeave id of the room to leave, or null
   * @param spectator whether to join as a spectator
   */
  public static of(
    id: number | null,
    name: string | null,
    password: string | null = null,
    roomToLeave: number | null = null,
    spectator = false,
  ): JoinRoomRequest {
    return new JoinRoomRequest(id, name, password, roomToLeave, spectator)
  }

  /**
   * A join that names the room by id
   * @param id id of the room to join
   * @param password password for the room, or null
   * @param roomToLeave id of the room to leave, or null
   * @param spectator whether to join as a spectator
   */
  public static byId(
    id: number,
    password: string | null = null,
    roomToLeave: number | null = null,
    spectator = false,
  ): JoinRoomRequest {
    return new JoinRoomRequest(id, null, password, roomToLeave, spectator)
  }

  /**
   * A join that names the room by name
   * @param name name of the room to join
   * @param password password for the room, or null
   * @param roomToLeave id of the room to leave, or null
   * @param spectator whether to join as a spectator
   */
  public static byName(
    name: string,
    password: string | null = null,
    roomToLeave: number | null = null,
    spectator = false,
  ): JoinRoomRequest {
    return new JoinRoomRequest(null, name, password, roomToLeave, spectator)
  }
}
