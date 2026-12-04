import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { WebRpcResponse } from '../../../packet/rpc/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * The answer to a web service call
 * @class
 */
export class WebRpcResponseFormat implements BalancingFormat<WebRpcResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.WEB_RPC

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<WebRpcResponse> = WebRpcResponse

  /**
   * Reads what the web service answered, or the error
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): WebRpcResponse {
    if (reader.failed) {
      return WebRpcResponse.failure(reader.returnCode, reader.debugMessage)
    }

    return WebRpcResponse.success(
      reader.text(ParameterCode.URI_PATH),
      reader.byte(ParameterCode.WEB_RPC_RETURN_CODE),
      reader.value(ParameterCode.WEB_RPC_PARAMETERS),
      reader.text(ParameterCode.WEB_RPC_RETURN_MESSAGE),
    )
  }

  /**
   * Writes what the web service answered
   * @param packet what to send
   * @param writer the response's parameters
   */
  public write(packet: WebRpcResponse, writer: ParameterWriter): void {
    writer
      .text(ParameterCode.URI_PATH, packet.uriPath)
      .byte(ParameterCode.WEB_RPC_RETURN_CODE, packet.resultCode)
      .value(ParameterCode.WEB_RPC_PARAMETERS, packet.parameters)
      .text(ParameterCode.WEB_RPC_RETURN_MESSAGE, packet.message)
  }
}
