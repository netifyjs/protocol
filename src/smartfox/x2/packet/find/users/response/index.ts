import type { User } from '../../../../entity/user/index.ts'

/**
 * Users that matched a search
 * @class
 */
export class FindUsersResponse {
  /**
   * Every match, possibly none
   */
  public readonly users: readonly User[]

  /**
   * @param users every match, possibly none
   */
  private constructor(users: readonly User[]) {
    this.users = users
  }

  /**
   * A user search result
   * @param users every match, possibly none
   */
  public static of(users: readonly User[]): FindUsersResponse {
    return new FindUsersResponse(users)
  }
}
