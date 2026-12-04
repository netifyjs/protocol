import type { VariableMap, VariableValue } from '../variable/index.ts'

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
   * The name they logged in with
   */
  public readonly name: string

  /**
   * Whether they can kick and ban
   */
  public moderator: boolean

  /**
   * Whether they're watching in the room this copy sits in
   */
  public spectator: boolean

  /**
   * Their seat in the room this copy sits in, or -1
   */
  public playerId: number

  /**
   * Their user variables
   */
  public readonly variables: VariableMap

  /**
   * @param id their id for this session
   * @param name the name they logged in with
   * @param moderator whether they can kick and ban
   * @param variables their user variables
   */
  private constructor(
    id: number,
    name: string,
    moderator: boolean,
    variables: VariableMap,
  ) {
    this.id = id
    this.name = name
    this.moderator = moderator
    this.spectator = false
    this.playerId = -1
    this.variables = variables
  }

  /**
   * A user with no variables
   * @param id their id for this session
   * @param name the name they logged in with
   * @param moderator whether they can kick and ban
   */
  public static of(id: number, name: string, moderator = false): User {
    return new User(id, name, moderator, new Map<string, VariableValue>())
  }

  /**
   * A copy for one room, sharing this user's variables
   * @param spectator whether they watch there
   * @param playerId their seat there, or -1
   */
  public seated(spectator: boolean, playerId: number): User {
    const copy = new User(this.id, this.name, this.moderator, this.variables)
    copy.spectator = spectator
    copy.playerId = playerId

    return copy
  }
}
