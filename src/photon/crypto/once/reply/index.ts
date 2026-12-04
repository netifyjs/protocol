import { AuthParameter } from '../../code/index.ts'
import type { EncryptionData } from '../../data/index.ts'

/**
 * What a Name Server puts in its answer
 */
export type OnceReplyFields = {
  /**
   * Master address for the transport the client expects
   */
  readonly address: string

  /**
   * The sealed token
   */
  readonly token: string

  /**
   * Name of the player
   */
  readonly userId: string

  /**
   * Mode and secrets for the next connections
   */
  readonly encryptionData: EncryptionData

  /**
   * Values custom authentication returned, or null
   */
  readonly data: Readonly<Record<string, unknown>> | null

  /**
   * Nickname from custom authentication, or null
   */
  readonly nickname: string | null
}

/**
 * Parameters of a successful authenticate once response
 * @class
 */
export class OnceReply {
  /**
   * Values by parameter code
   */
  public readonly parameters: ReadonlyMap<number, unknown>

  /**
   * @param parameters values by parameter code
   */
  private constructor(parameters: ReadonlyMap<number, unknown>) {
    this.parameters = parameters
  }

  /**
   * The answer of a Name Server
   * @param fields address, token and secrets
   */
  public static nameServer(fields: OnceReplyFields): OnceReply {
    const parameters = new Map<number, unknown>([
      [AuthParameter.ADDRESS, fields.address],
      [AuthParameter.TOKEN, fields.token],
      [AuthParameter.USER_ID, fields.userId],
      [AuthParameter.ENCRYPTION_DATA, fields.encryptionData.entries()],
    ])
    if (fields.data !== null) parameters.set(AuthParameter.DATA, fields.data)
    if (fields.nickname !== null) {
      parameters.set(AuthParameter.NICKNAME, fields.nickname)
    }

    return new OnceReply(parameters)
  }

  /**
   * What a Master sends after an init request with a good token
   * @param token the renewed token
   */
  public static master(token: string): OnceReply {
    return new OnceReply(
      new Map<number, unknown>([
        [AuthParameter.POSITION, 0],
        [AuthParameter.TOKEN, token],
      ]),
    )
  }

  /**
   * What a Game Server sends after an init request with a good token
   */
  public static game(): OnceReply {
    return new OnceReply(
      new Map<number, unknown>([[AuthParameter.POSITION, 0]]),
    )
  }
}
