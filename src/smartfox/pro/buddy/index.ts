/**
 * Someone on a user's buddy list
 * @class
 */
export class Buddy {
  /**
   * Their user id, -1 while offline
   */
  public readonly id: number

  /**
   * Their name
   */
  public readonly name: string

  /**
   * Whether they're logged in
   */
  public online: boolean

  /**
   * Whether the list's owner has blocked them
   */
  public blocked: boolean

  /**
   * Their buddy variables, always text
   */
  public readonly variables: Map<string, string>

  /**
   * @param id their user id
   * @param name their name
   * @param online whether they're logged in
   * @param blocked whether they're blocked
   */
  private constructor(
    id: number,
    name: string,
    online: boolean,
    blocked: boolean,
  ) {
    this.id = id
    this.name = name
    this.online = online
    this.blocked = blocked
    this.variables = new Map<string, string>()
  }

  /**
   * A buddy with no variables
   * @param id their user id
   * @param name their name
   * @param online whether they're logged in
   * @param blocked whether they're blocked
   */
  public static of(
    id: number,
    name: string,
    online = true,
    blocked = false,
  ): Buddy {
    return new Buddy(id, name, online, blocked)
  }
}
