import type { SfsError } from '../../../../packet/error/index.ts'

/**
 * Why a quick join found no game
 * @class
 */
export class QuickJoinGameResponse {
  /**
   * Why it failed, or null
   */
  public readonly error: SfsError | null

  /**
   * @param error why it failed, or null
   */
  private constructor(error: SfsError | null) {
    this.error = error
  }

  /**
   * An empty answer clients ignore
   */
  public static success(): QuickJoinGameResponse {
    return new QuickJoinGameResponse(null)
  }

  /**
   * A quick join that found nothing to join
   * @param error why it failed
   */
  public static failure(error: SfsError): QuickJoinGameResponse {
    return new QuickJoinGameResponse(error)
  }
}
