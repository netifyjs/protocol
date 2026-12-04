import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EncryptionMode } from '../../../../crypto/mode/index.ts'
import { ConnectionProtocol } from '../../../../crypto/protocol/index.ts'
import { CredentialsFormat } from '../../shared/credentials/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { AuthenticateOnceRequest } from '../../../packet/once/request/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * An authenticate once from a client
 * @class
 */
export class AuthenticateOnceRequestFormat implements BalancingFormat<AuthenticateOnceRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.AUTHENTICATE_ONCE

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<AuthenticateOnceRequest> =
    AuthenticateOnceRequest

  /**
   * Handles the parameters that say who the client is
   */
  private readonly credentials: CredentialsFormat = new CredentialsFormat()

  /**
   * Reads the transport, the encryption mode and the credentials
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): AuthenticateOnceRequest {
    reader
      .require(ParameterCode.EXPECTED_PROTOCOL)
      .require(ParameterCode.ENCRYPTION_MODE)
      .require(ParameterCode.REGION)

    return AuthenticateOnceRequest.of(
      reader.byte(ParameterCode.EXPECTED_PROTOCOL) ?? ConnectionProtocol.UDP,
      reader.byte(ParameterCode.ENCRYPTION_MODE) ?? EncryptionMode.PAYLOAD,
      this.credentials.read(reader),
      reader.value(ParameterCode.TOKEN),
    )
  }

  /**
   * Writes whatever the request holds
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: AuthenticateOnceRequest, writer: ParameterWriter): void {
    writer
      .value(ParameterCode.TOKEN, packet.token)
      .byte(ParameterCode.EXPECTED_PROTOCOL, packet.expectedProtocol)
      .byte(ParameterCode.ENCRYPTION_MODE, packet.encryptionMode)
    this.credentials.write(packet.credentials, writer)
  }
}
