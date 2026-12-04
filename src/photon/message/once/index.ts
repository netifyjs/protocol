/* eslint-disable @typescript-eslint/no-extraneous-class */
import { ParameterTable } from '../../binary/parameters/index.ts'
import { OperationResponse } from '../../binary/response/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { AuthCode } from '../../crypto/code/index.ts'
import { OnceReply } from '../../crypto/once/reply/index.ts'
import type { Refusal } from '../../crypto/refusal/index.ts'
import { Envelope } from '../../envelope/index.ts'

/**
 * The response a server sends unasked after an init request with a token
 * @class
 */
export class OnceAnswer {
  /**
   * What a Master sends for a good token
   * @param token the renewed token
   */
  public static master(token: string): Envelope<OperationResponse> {
    return OnceAnswer.accepted(OnceReply.master(token))
  }

  /**
   * What a Game Server sends for a good token
   */
  public static game(): Envelope<OperationResponse> {
    return OnceAnswer.accepted(OnceReply.game())
  }

  /**
   * What any server sends before it hangs up on a bad token
   * @param refusal return code and debug message
   */
  public static refused(refusal: Refusal): Envelope<OperationResponse> {
    return Envelope.reliable<OperationResponse>(
      OperationResponse.failure(
        AuthCode.AUTHENTICATE_ONCE,
        refusal.code,
        refusal.message,
      ),
    )
  }

  /**
   * A successful response with a reply's parameters
   * @param reply queue position and maybe a token
   */
  private static accepted(reply: OnceReply): Envelope<OperationResponse> {
    const parameters = ParameterTable.of()
    for (const [code, value] of reply.parameters) {
      parameters.set(code, OnceAnswer.typed(value))
    }

    return Envelope.reliable<OperationResponse>(
      OperationResponse.success(AuthCode.AUTHENTICATE_ONCE, parameters),
    )
  }

  /**
   * A reply value with its Photon type
   * @param value a queue position or a token
   */
  private static typed(value: unknown): PhotonValue {
    if (typeof value === 'number') return PhotonValue.int(value)
    if (typeof value === 'string') return PhotonValue.string(value)

    throw new TypeError('Reply value has no type')
  }
}
