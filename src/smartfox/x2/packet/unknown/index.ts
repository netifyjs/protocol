import type { SfsObject } from '../../data/object/index.ts'

/**
 * A message no format is registered for
 * @class
 */
export class UnknownMessage {
  /**
   * Controller it was for
   */
  public readonly controller: number

  /**
   * Its request, response or event id
   */
  public readonly action: number

  /**
   * Its parameters as they arrived
   */
  public readonly params: SfsObject

  /**
   * @param controller controller it was for
   * @param action its request, response or event id
   * @param params its parameters as they arrived
   */
  private constructor(controller: number, action: number, params: SfsObject) {
    this.controller = controller
    this.action = action
    this.params = params
  }

  /**
   * A message kept as it arrived
   * @param controller controller it was for
   * @param action its request, response or event id
   * @param params its parameters as they arrived
   */
  public static of(
    controller: number,
    action: number,
    params: SfsObject,
  ): UnknownMessage {
    return new UnknownMessage(controller, action, params)
  }
}
