import { ParameterTable } from '../../binary/parameters/index.ts'
import { OperationRequest } from '../../binary/request/index.ts'
import { OperationResponse } from '../../binary/response/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { ExchangeCode } from '../../crypto/code/index.ts'
import { AuthErrorCode } from '../../crypto/error/index.ts'
import { KeyExchange } from '../../crypto/exchange/index.ts'
import {
  EncryptionMethod,
  type EncryptionMethodId,
} from '../../crypto/method/index.ts'
import { ServerClock } from '../../tcp/clock/index.ts'
import type { PhotonPeer } from '../peer/index.ts'

/**
 * Numbers of the ping operation
 */
export const PingCode = {
  /**
   * Internal operation that measures the round trip
   */
  OPERATION: 1,

  /**
   * Parameter with the client's time
   */
  CLIENT_TIME: 1,

  /**
   * Response parameter with the server's time
   */
  SERVER_TIME: 2,
} as const

/**
 * Answers the operations the client library sends for itself
 * @class
 */
export class InternalOperations {
  /**
   * Stamps ping answers
   */
  private readonly clock: ServerClock

  /**
   * @param clock stamps ping answers
   */
  public constructor(clock: ServerClock = new ServerClock()) {
    this.clock = clock
  }

  /**
   * The request that starts a key exchange
   * @param key this end's public key
   * @param method hash and padding to ask for
   */
  public static exchange(
    key: Uint8Array,
    method: EncryptionMethodId = EncryptionMethod.SHA256_PKCS7,
  ): OperationRequest {
    const parameters = ParameterTable.of().set(
      ExchangeCode.CLIENT_KEY,
      PhotonValue.bytes(key),
    )
    if (method !== EncryptionMethod.SHA256_PKCS7) {
      parameters.set(ExchangeCode.MODE, PhotonValue.byte(method))
    }

    return OperationRequest.of(ExchangeCode.OPERATION, parameters)
  }

  /**
   * The request that measures the round trip
   * @param clientTime milliseconds on the client's own clock
   */
  public static ping(clientTime: number): OperationRequest {
    return OperationRequest.of(
      PingCode.OPERATION,
      ParameterTable.of().set(
        PingCode.CLIENT_TIME,
        PhotonValue.int(clientTime | 0),
      ),
    )
  }

  /**
   * The hash and padding a mode number stands for, or null
   * @param mode what the request carried, or null
   */
  private static method(mode: PhotonValue | null): EncryptionMethodId | null {
    if (mode === null) return EncryptionMethod.SHA256_PKCS7

    switch (mode.integer()) {
      case EncryptionMethod.SHA256_PKCS7:
        return EncryptionMethod.SHA256_PKCS7
      case EncryptionMethod.MD5_ISO10126:
        return EncryptionMethod.MD5_ISO10126
      default:
        return null
    }
  }

  /**
   * Runs an internal operation and gives its answer
   * @param request what the client sent
   * @param peer the connection it came in on
   */
  public answer(
    request: OperationRequest,
    peer: PhotonPeer,
  ): OperationResponse {
    switch (request.code) {
      case ExchangeCode.OPERATION:
        return this.exchange(request, peer)
      case PingCode.OPERATION:
        return this.ping(request)
      default:
        return OperationResponse.failure(
          request.code,
          AuthErrorCode.OPERATION_INVALID,
          'Unknown operation code',
        )
    }
  }

  /**
   * Swaps public keys and gives the connection its cipher
   * @param request what the client sent
   * @param peer the connection it came in on
   */
  private exchange(
    request: OperationRequest,
    peer: PhotonPeer,
  ): OperationResponse {
    const key = request.parameters.get(ExchangeCode.CLIENT_KEY)?.raw() ?? null
    const method = InternalOperations.method(
      request.parameters.get(ExchangeCode.MODE),
    )
    const reason = InternalOperations.refusal(key, method)
    if (key === null || method === null || reason !== null) {
      return InternalOperations.refused(reason ?? 'Key exchange failed')
    }

    const exchange = KeyExchange.generate()
    try {
      peer.encipher(exchange.cipher(key, method))
    } catch {
      return InternalOperations.refused('Client key is invalid')
    }

    return OperationResponse.success(
      ExchangeCode.OPERATION,
      ParameterTable.of().set(
        ExchangeCode.SERVER_KEY,
        PhotonValue.bytes(exchange.publicKey()),
      ),
    )
  }

  /**
   * Why a key exchange can't start, or null
   * @param key the client's public key, or null
   * @param method hash and padding the client asked for, or null
   */
  private static refusal(
    key: Uint8Array | null,
    method: EncryptionMethodId | null,
  ): string | null {
    if (key === null || key.length === 0) return 'Client key is missing'
    if (method === null) return 'Encryption mode is unknown'

    return null
  }

  /**
   * The answer to a key exchange that failed
   * @param reason what went wrong
   */
  private static refused(reason: string): OperationResponse {
    return OperationResponse.failure(
      ExchangeCode.OPERATION,
      AuthErrorCode.OPERATION_INVALID,
      reason,
    )
  }

  /**
   * Echoes the client's time next to the server's
   * @param request what the client sent
   */
  private ping(request: OperationRequest): OperationResponse {
    const sent = request.parameters.get(PingCode.CLIENT_TIME)
    const echo =
      sent !== null && sent.integer() !== null ? sent : PhotonValue.int(0)

    return OperationResponse.success(
      PingCode.OPERATION,
      ParameterTable.of()
        .set(PingCode.CLIENT_TIME, echo)
        .set(PingCode.SERVER_TIME, PhotonValue.int(this.clock.now())),
    )
  }
}
