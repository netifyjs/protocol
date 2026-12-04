import { SfsArray } from '../../data/array/index.ts'
import { Privilege, type PrivilegeId } from '../privilege/index.ts'
import { UserVariable } from '../variable/user/index.ts'
import { Vec3D } from '../vector/index.ts'

/**
 * Someone logged in, as clients see them
 * @class
 */
export class User {
  /**
   * Their id for this session
   */
  public readonly id: number

  /**
   * The name they play under
   */
  public readonly name: string

  /**
   * What they're allowed to do
   */
  public privilege: PrivilegeId

  /**
   * Their seat in the room this copy came from, -1 for a spectator
   */
  public playerId: number

  /**
   * Where they came into view, or null
   */
  public entry: Vec3D | null

  /**
   * Their user variables by name
   */
  public readonly variables: Map<string, UserVariable>

  /**
   * @param id their id for this session
   * @param name the name they play under
   * @param privilege what they're allowed to do
   */
  private constructor(id: number, name: string, privilege: PrivilegeId) {
    this.id = id
    this.name = name
    this.privilege = privilege
    this.playerId = 0
    this.entry = null
    this.variables = new Map<string, UserVariable>()
  }

  /**
   * A user with no variables
   * @param id their id for this session
   * @param name the name they play under
   * @param privilege what they're allowed to do
   */
  public static of(
    id: number,
    name: string,
    privilege: PrivilegeId = Privilege.STANDARD,
  ): User {
    return new User(id, name, privilege)
  }

  /**
   * Whether they can kick and ban
   */
  public get moderator(): boolean {
    return this.privilege >= Privilege.MODERATOR
  }

  /**
   * The user an array describes
   * @param array one user as it travelled
   */
  public static fromArray(array: SfsArray): User {
    const privilege = array.getNumber(2) ?? Privilege.STANDARD
    const user = new User(
      array.getInt(0) ?? -1,
      array.getUtfString(1) ?? '',
      privilege >= Privilege.GUEST && privilege <= Privilege.ADMINISTRATOR
        ? privilege
        : Privilege.STANDARD,
    )

    user.playerId = array.getNumber(3) ?? 0
    for (const variable of UserVariable.fromList(array.getSfsArray(4))) {
      user.variables.set(variable.name, variable)
    }

    user.entry = Vec3D.fromEntry(array.entry(5))
    return user
  }

  /**
   * The user as it travels
   * @param playerId their seat in the room the message is about
   * @param entry where they came into view, or null
   */
  public toArray(
    playerId: number = this.playerId,
    entry: Vec3D | null = null,
  ): SfsArray {
    const array = SfsArray.of()
      .addInt(this.id)
      .addUtfString(this.name)
      .addShort(this.privilege)
      .addShort(playerId)
      .addSfsArray(UserVariable.toList(this.variables.values()))

    if (entry !== null) entry.add(array)
    return array
  }
}
