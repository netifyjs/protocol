import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * Where someone stands in the buddy system
 */
export const BuddyOnlineState = {
  /**
   * Visible to their buddies
   */
  ONLINE: 0,
  /**
   * Connected but hidden from their buddies
   */
  OFFLINE: 1,
  /**
   * Gone from the server
   */
  LEFT_THE_SERVER: 2,
} as const

/**
 * A change in whether someone shows as online to their buddies
 * @class
 */
export class GoOnlineResponse {
  /**
   * Name of whoever changed state
   */
  public readonly name: string

  /**
   * One of the buddy online states
   */
  public readonly state: number

  /**
   * Their current user id, -1 for none
   */
  public readonly id: number

  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param name name of whoever changed state
   * @param state one of the buddy online states
   * @param id their current user id, -1 for none
   * @param error why it failed, or null
   */
  private constructor(
    name: string,
    state: number,
    id: number,
    error: SfsError | null,
  ) {
    this.name = name
    this.state = state
    this.id = id
    this.error = error
  }

  /**
   * A state change for the user or one of their buddies
   * @param name name of whoever changed state
   * @param state one of the buddy online states
   * @param id their current user id, -1 for none
   */
  public static success(
    name: string,
    state: number,
    id = -1,
  ): GoOnlineResponse {
    return new GoOnlineResponse(name, state, id, null)
  }

  /**
   * A state change the server turned down
   * @param error why it failed
   */
  public static failure(error: SfsError): GoOnlineResponse {
    return new GoOnlineResponse('', BuddyOnlineState.OFFLINE, -1, error)
  }
}
