import type { User } from '../user/index.ts'
import type { VariableMap, VariableValue } from '../variable/index.ts'

/**
 * A room as clients see it
 * @class
 */
export class Room {
  /**
   * Its id
   */
  public readonly id: number

  /**
   * Its name
   */
  public readonly name: string

  /**
   * Most players it holds
   */
  public readonly maxUsers: number

  /**
   * Most spectators it holds
   */
  public maxSpectators: number

  /**
   * Whether it goes away once it empties
   */
  public temporary: boolean

  /**
   * Whether it's a game room
   */
  public game: boolean

  /**
   * Whether it needs a password
   */
  public locked: boolean

  /**
   * Whether it's a limbo room
   */
  public limbo: boolean

  /**
   * Players inside
   */
  public userCount: number

  /**
   * Spectators inside
   */
  public spectatorCount: number

  /**
   * What joiners have to type, empty for none
   */
  public password: string

  /**
   * Id of whoever made it, -1 for the server
   */
  public owner: number

  /**
   * Its room variables
   */
  public readonly variables: VariableMap

  /**
   * Everyone inside with their seat here, by user id
   */
  public readonly users: Map<number, User>

  /**
   * @param id its id
   * @param name its name
   * @param maxUsers most players it holds
   */
  private constructor(id: number, name: string, maxUsers: number) {
    this.id = id
    this.name = name
    this.maxUsers = maxUsers
    this.maxSpectators = 0
    this.temporary = false
    this.game = false
    this.locked = false
    this.limbo = false
    this.userCount = 0
    this.spectatorCount = 0
    this.password = ''
    this.owner = -1
    this.variables = new Map<string, VariableValue>()
    this.users = new Map<number, User>()
  }

  /**
   * An empty room
   * @param id its id
   * @param name its name
   * @param maxUsers most players it holds
   */
  public static of(id: number, name: string, maxUsers: number): Room {
    return new Room(id, name, maxUsers)
  }

  /**
   * Lets a user in and counts them
   * @param user who's joining
   */
  public add(user: User): this {
    if (this.users.has(user.id)) return this

    this.users.set(user.id, user)
    if (user.spectator) this.spectatorCount += 1
    else this.userCount += 1

    return this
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
   * Takes a user out, false if they weren't inside
   * @param id who's leaving
   */
  public remove(id: number): boolean {
    const user = this.users.get(id)
    if (user === undefined) return false

    this.users.delete(id)
    if (user.spectator) this.spectatorCount -= 1
    else this.userCount -= 1

    return true
  }
}
