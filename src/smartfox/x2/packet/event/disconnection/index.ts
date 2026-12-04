/**
 * Why a client lost its connection
 */
export const DisconnectionReason = {
  /**
   * Silent for too long
   */
  IDLE: 0,
  /**
   * Thrown out by a moderator
   */
  KICK: 1,
  /**
   * Thrown out and barred from coming back
   */
  BAN: 2,
  /**
   * The client hung up itself
   */
  MANUAL: 3,
  /**
   * The socket dropped for no known reason
   */
  UNKNOWN: 4,
} as const

/**
 * Tells a client the server is about to drop it
 * @class
 */
export class ClientDisconnectionEvent {
  /**
   * One of the disconnection reasons
   */
  public readonly reason: number

  /**
   * @param reason one of the disconnection reasons
   */
  private constructor(reason: number) {
    this.reason = reason
  }

  /**
   * A disconnection for any reason
   * @param reason one of the disconnection reasons
   */
  public static of(reason: number): ClientDisconnectionEvent {
    return new ClientDisconnectionEvent(reason)
  }

  /**
   * For a client that went quiet
   */
  public static idle(): ClientDisconnectionEvent {
    return new ClientDisconnectionEvent(DisconnectionReason.IDLE)
  }

  /**
   * For a client being kicked
   */
  public static kick(): ClientDisconnectionEvent {
    return new ClientDisconnectionEvent(DisconnectionReason.KICK)
  }

  /**
   * For a client being banned
   */
  public static ban(): ClientDisconnectionEvent {
    return new ClientDisconnectionEvent(DisconnectionReason.BAN)
  }
}
