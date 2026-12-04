import { SfsArray } from '../../data/array/index.ts'
import { BuddyVariable } from '../variable/buddy/index.ts'

/**
 * Someone on a user's buddy list
 * @class
 */
export class Buddy {
  /**
   * Variable that says whether they show as online
   */
  public static readonly ONLINE: string = '$__BV_ONLINE__'

  /**
   * Variable that holds their custom state
   */
  public static readonly STATE: string = '$__BV_STATE__'

  /**
   * Variable that holds their nickname
   */
  public static readonly NICKNAME: string = '$__BV_NICKNAME__'

  /**
   * Their user id, -1 while they aren't logged in
   */
  public id: number

  /**
   * Their name
   */
  public readonly name: string

  /**
   * Whether the list's owner has blocked them
   */
  public blocked: boolean

  /**
   * Whether they were added by the server for one session
   */
  public temporary: boolean

  /**
   * Their buddy variables by name
   */
  public readonly variables: Map<string, BuddyVariable>

  /**
   * @param id their user id, -1 while they aren't logged in
   * @param name their name
   * @param blocked whether the list's owner has blocked them
   * @param temporary whether they were added by the server for one session
   */
  private constructor(
    id: number,
    name: string,
    blocked: boolean,
    temporary: boolean,
  ) {
    this.id = id
    this.name = name
    this.blocked = blocked
    this.temporary = temporary
    this.variables = new Map<string, BuddyVariable>()
  }

  /**
   * A buddy with no variables
   * @param id their user id, -1 while they aren't logged in
   * @param name their name
   * @param blocked whether the list's owner has blocked them
   * @param temporary whether they were added by the server for one session
   */
  public static of(
    id: number,
    name: string,
    blocked = false,
    temporary = false,
  ): Buddy {
    return new Buddy(id, name, blocked, temporary)
  }

  /**
   * The buddy an array describes
   * @param array one buddy as it travelled
   */
  public static fromArray(array: SfsArray): Buddy {
    const buddy = new Buddy(
      array.getInt(0) ?? -1,
      array.getUtfString(1) ?? '',
      array.getBool(2) ?? false,
      array.getBool(4) ?? false,
    )

    for (const variable of BuddyVariable.fromList(array.getSfsArray(3))) {
      buddy.variables.set(variable.name, variable)
    }

    return buddy
  }

  /**
   * The buddy as it travels
   */
  public toArray(): SfsArray {
    return SfsArray.of()
      .addInt(this.id)
      .addUtfString(this.name)
      .addBool(this.blocked)
      .addSfsArray(BuddyVariable.toList(this.variables.values()))
      .addBool(this.temporary)
  }
}
