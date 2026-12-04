/**
 * The first message of every connection
 * @class
 */
export class HandshakeRequest {
  /**
   * Version of the client library
   */
  public readonly api: string

  /**
   * What kind of client it is
   */
  public readonly client: string

  /**
   * Token of the session to resume, or null
   */
  public readonly reconnectionToken: string | null

  /**
   * @param api version of the client library
   * @param client what kind of client it is
   * @param reconnectionToken token of the session to resume, or null
   */
  private constructor(
    api: string,
    client: string,
    reconnectionToken: string | null,
  ) {
    this.api = api
    this.client = client
    this.reconnectionToken = reconnectionToken
  }

  /**
   * A handshake
   * @param api version of the client library
   * @param client what kind of client it is
   * @param reconnectionToken token of the session to resume, or null
   */
  public static of(
    api: string,
    client: string,
    reconnectionToken: string | null = null,
  ): HandshakeRequest {
    return new HandshakeRequest(api, client, reconnectionToken)
  }
}
