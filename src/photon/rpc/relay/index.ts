/* eslint-disable @typescript-eslint/no-extraneous-class */
import { ErrorCode } from '../../balancing/code/error/index.ts'
import { OperationCode } from '../../balancing/code/operation/index.ts'
import { ParameterCode } from '../../balancing/code/parameter/index.ts'
import type { WebRpcRequest } from '../../balancing/packet/rpc/request/index.ts'
import { UnknownResponse } from '../../balancing/packet/unknown/index.ts'
import { ParameterTable } from '../../binary/parameters/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import type { AuthToken } from '../../crypto/token/record/index.ts'
import { WebRpcFault } from '../fault/index.ts'
import type {
  WebRpcCall,
  WebRpcResult,
  WebRpcService,
} from '../service/index.ts'

/**
 * Takes a client's WebRPC call to a web service and back
 * @class
 */
export class WebRpcRelay {
  /**
   * Runs one call and builds the response a client gets
   * @param service runs the call
   * @param packet path and parameters of the call
   * @param userId who's calling, or null
   * @param authCookie values custom authentication left in the token, or null
   */
  public static async run(
    service: WebRpcService,
    packet: WebRpcRequest,
    userId: string | null,
    authCookie: AuthToken['authCookie'],
  ): Promise<UnknownResponse> {
    const result = await WebRpcRelay.ask(service, {
      /**
       * Path the client asked for
       */
      uriPath: packet.uriPath,
      /**
       * What the client sends along
       */
      parameters: packet.parameters,
      /**
       * Web flags of the call
       */
      webFlags: packet.webFlags,
      /**
       * Who's calling
       */
      userId,
      /**
       * What custom authentication left in the token
       */
      authCookie,
    })

    return WebRpcRelay.answer(packet.uriPath, result)
  }

  /**
   * What the service answered
   * @param service runs the call
   * @param call path, parameters and caller
   */
  private static async ask(
    service: WebRpcService,
    call: WebRpcCall,
  ): Promise<WebRpcResult> {
    try {
      return await service.call(call)
    } catch (cause) {
      throw WebRpcFault.thrown(cause)
    }
  }

  /**
   * The response for a call that went through
   * @param uriPath path the client asked for
   * @param result what the web service answered
   */
  private static answer(
    uriPath: string,
    result: WebRpcResult,
  ): UnknownResponse {
    const parameters = ParameterTable.of()
      .set(
        ParameterCode.WEB_RPC_RETURN_CODE,
        PhotonValue.byte(result.resultCode),
      )
      .set(
        ParameterCode.WEB_RPC_RETURN_MESSAGE,
        result.message === null
          ? PhotonValue.null()
          : PhotonValue.string(result.message),
      )
      .set(
        ParameterCode.URI_PATH,
        PhotonValue.string(uriPath.split('?')[0] ?? uriPath),
      )
    if (result.parameters !== null) {
      parameters.set(ParameterCode.WEB_RPC_PARAMETERS, result.parameters)
    }

    return UnknownResponse.of(
      OperationCode.WEB_RPC,
      ErrorCode.OK,
      result.debugMessage ?? '',
      parameters,
    )
  }
}
