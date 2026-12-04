/**
 * Custom authentication couldn't run at all
 * @class
 */
export class AuthenticationFailure extends Error {
  /**
   * @param message text the client is shown
   * @param options cause, if another error led here
   */
  public constructor(message: string, options?: ErrorOptions) {
    super(message, options)

    this.name = 'AuthenticationFailure'
  }
}
