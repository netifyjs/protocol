import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { WebRpcRequest } from '../../../packet/rpc/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * A web service call from a client
 * @class
 */
export class WebRpcRequestFormat implements BalancingFormat<WebRpcRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.WEB_RPC

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<WebRpcRequest> = WebRpcRequest

  /**
   * Reads the path, the parameters and the flags
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): WebRpcRequest {
    return WebRpcRequest.of(
      reader.require(ParameterCode.URI_PATH).text(ParameterCode.URI_PATH) ?? '',
      reader.value(ParameterCode.WEB_RPC_PARAMETERS),
      reader.convertible(ParameterCode.EVENT_FORWARD),
    )
  }

  /**
   * Writes the path, the parameters and the flags
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: WebRpcRequest, writer: ParameterWriter): void {
    writer
      .text(ParameterCode.URI_PATH, packet.uriPath)
      .value(ParameterCode.WEB_RPC_PARAMETERS, packet.parameters)
      .byte(ParameterCode.EVENT_FORWARD, packet.webFlags)
  }
}
