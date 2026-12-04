import { SfsArray } from '../../data/array/index.ts'
import type {
  GameSettings,
  MMOSettings,
  RoomEvents,
  RoomExtension,
  RoomPermissions,
} from '../settings/index.ts'
import type { User } from '../user/index.ts'
import { RoomVariable } from '../variable/room/index.ts'
import { Vec3D } from '../vector/index.ts'

/**
 * A room as clients see it, plus what the server keeps about it
 * @class
 */
export class Room {
  /**
   * Group of a room that names none
   */
  public static readonly defaultGroup: string = 'default'

  /**
   * Elements an MMO room's array always has
   */
  private static readonly mmoSize: number = 14

  /**
   * Its id
   */
  public readonly id: number

  /**
   * Its name
   */
  public name: string

  /**
   * Group it belongs to
   */
  public readonly groupId: string

  /**
   * Whether it's a game room
   */
  public game: boolean

  /**
   * Whether it's left out of room lists
   */
  public hidden: boolean

  /**
   * What joiners have to type, empty for none
   */
  public password: string

  /**
   * Whether it needs a password, as the wire says it
   */
  public passwordProtected: boolean

  /**
   * Players inside
   */
  public userCount: number

  /**
   * Most players it holds
   */
  public maxUsers: number

  /**
   * Spectators inside
   */
  public spectatorCount: number

  /**
   * Most spectators it holds
   */
  public maxSpectators: number

  /**
   * Most room variables it holds
   */
  public maxVariables: number

  /**
   * Id of whoever made it, -1 for the server
   */
  public owner: number

  /**
   * Whether it's removed once it empties
   */
  public dynamic: boolean

  /**
   * Whether only the owner may invite people in
   */
  public allowOwnerOnlyInvitation: boolean

  /**
   * What users may change about it
   */
  public permissions: RoomPermissions

  /**
   * Which events clients are told about
   */
  public events: RoomEvents

  /**
   * Server-side code it asked for, or null
   */
  public extension: RoomExtension | null

  /**
   * What makes it an MMO room, or null
   */
  public mmo: MMOSettings | null

  /**
   * What makes it a managed game, or null
   */
  public gameSettings: GameSettings | null

  /**
   * Its room variables by name
   */
  public readonly variables: Map<string, RoomVariable>

  /**
   * Everyone inside with their seat here, by user id
   */
  public readonly users: Map<number, User>

  /**
   * @param id its id
   * @param name its name
   * @param groupId group it belongs to
   */
  private constructor(id: number, name: string, groupId: string) {
    this.id = id
    this.name = name
    this.groupId = groupId
    this.game = false
    this.hidden = false
    this.password = ''
    this.passwordProtected = false
    this.userCount = 0
    this.maxUsers = 10
    this.spectatorCount = 0
    this.maxSpectators = 0
    this.maxVariables = 5
    this.owner = -1
    this.dynamic = false
    this.allowOwnerOnlyInvitation = true
    this.permissions = {
      allowNameChange: false,
      allowPasswordStateChange: false,
      allowPublicMessages: true,
      allowResizing: false,
    }
    this.events = {
      allowUserEnter: true,
      allowUserExit: true,
      allowUserCountChange: true,
      allowUserVariablesUpdate: true,
    }
    this.extension = null
    this.mmo = null
    this.gameSettings = null
    this.variables = new Map<string, RoomVariable>()
    this.users = new Map<number, User>()
  }

  /**
   * An empty room
   * @param id its id
   * @param name its name
   * @param groupId group it belongs to
   */
  public static of(
    id: number,
    name: string,
    groupId: string = Room.defaultGroup,
  ): Room {
    return new Room(id, name, groupId)
  }

  /**
   * Lowest free player seat, or -1
   */
  public seat(): number {
    const taken = new Set<number>()
    for (const user of this.users.values()) {
      taken.add(user.playerId)
    }

    for (let seat = 1; seat <= this.maxUsers; seat++) {
      if (!taken.has(seat)) return seat
    }

    return -1
  }

  /**
   * Lets a user in and counts them
   * @param user who's joining, with their seat here
   */
  public add(user: User): this {
    if (this.users.has(user.id)) return this

    this.users.set(user.id, user)
    if (this.game && user.playerId < 0) this.spectatorCount += 1
    else this.userCount += 1

    return this
  }

  /**
   * Takes a user out, false if they weren't inside
   * @param id who's leaving
   */
  public remove(id: number): boolean {
    const user = this.users.get(id)
    if (user === undefined) return false

    this.users.delete(id)
    if (this.game && user.playerId < 0) this.spectatorCount -= 1
    else this.userCount -= 1

    return true
  }

  /**
   * The room an array describes
   * @param array one room as it travelled
   */
  public static fromArray(array: SfsArray): Room {
    const room = new Room(
      array.getInt(0) ?? -1,
      array.getUtfString(1) ?? '',
      array.getUtfString(2) ?? Room.defaultGroup,
    )

    room.game = array.getBool(3) ?? false
    room.hidden = array.getBool(4) ?? false
    room.passwordProtected = array.getBool(5) ?? false
    room.userCount = array.getNumber(6) ?? 0
    room.maxUsers = array.getNumber(7) ?? 0
    for (const variable of RoomVariable.fromList(array.getSfsArray(8))) {
      room.variables.set(variable.name, variable)
    }

    if (room.game) {
      room.spectatorCount = array.getNumber(9) ?? 0
      room.maxSpectators = array.getNumber(10) ?? 0
    }

    const defaultAOI =
      array.size === Room.mmoSize ? Vec3D.fromEntry(array.entry(11)) : null
    if (defaultAOI !== null) {
      room.mmo = {
        defaultAOI,
        lowerLimit: Vec3D.fromEntry(array.entry(12)),
        higherLimit: Vec3D.fromEntry(array.entry(13)),
        userMaxLimboSeconds: 50,
        proximityListUpdateMillis: 250,
        sendAOIEntryPoint: true,
      }
    }

    return room
  }

  /**
   * The room as it travels
   * @param variables the room variables to include
   */
  public toArray(
    variables: Iterable<RoomVariable> = this.variables.values(),
  ): SfsArray {
    const array = SfsArray.of()
      .addInt(this.id)
      .addUtfString(this.name)
      .addUtfString(this.groupId)
      .addBool(this.game)
      .addBool(this.hidden)
      .addBool(this.passwordProtected)
      .addShort(this.userCount)
      .addShort(this.maxUsers)
      .addSfsArray(RoomVariable.toList(variables))

    if (this.game || this.mmo !== null) {
      array.addShort(this.spectatorCount).addShort(this.maxSpectators)
    }

    if (this.mmo === null) return array

    const float = this.mmo.defaultAOI.float
    this.mmo.defaultAOI.add(array, float)
    if (this.mmo.lowerLimit === null || this.mmo.higherLimit === null) {
      return array.addNull().addNull()
    }

    this.mmo.lowerLimit.add(array, float)
    this.mmo.higherLimit.add(array, float)
    return array
  }

  /**
   * A copy that carries only some of the room variables
   * @param variables the room variables to include
   */
  public view(variables: Iterable<RoomVariable>): Room {
    const copy = new Room(this.id, this.name, this.groupId)

    copy.game = this.game
    copy.hidden = this.hidden
    copy.passwordProtected = this.passwordProtected
    copy.userCount = this.userCount
    copy.maxUsers = this.maxUsers
    copy.spectatorCount = this.spectatorCount
    copy.maxSpectators = this.maxSpectators
    copy.mmo = this.mmo
    for (const variable of variables) {
      copy.variables.set(variable.name, variable)
    }

    return copy
  }
}
