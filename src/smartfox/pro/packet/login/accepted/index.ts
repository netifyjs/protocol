/**
 * Tells a client it is logged in
 * @class
 */
export class LoginAccepted {
  /**
   * Their user id
   */
  public readonly id: number

  /**
   * Name the server knows them by
   */
  public readonly name: string

  /**
   * Whether they can kick and ban
   */
  public readonly moderator: boolean

  /**
   * @param id their user id
   * @param name name the server knows them by
   * @param moderator whether they can kick and ban
   */
  private constructor(id: number, name: string, moderator: boolean) {
    this.id = id
    this.name = name
    this.moderator = moderator
  }

  /**
   * A successful login
   * @param id their user id
   * @param name name the server knows them by
   * @param moderator whether they can kick and ban
   */
  public static of(
    id: number,
    name: string,
    moderator: boolean,
  ): LoginAccepted {
    return new LoginAccepted(id, name, moderator)
  }
}
