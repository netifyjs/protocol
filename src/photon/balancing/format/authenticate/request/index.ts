import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { CredentialsFormat } from '../../shared/credentials/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { AuthenticateRequest } from '../../../packet/authenticate/request/index.ts'
import { ServerRole, type ServerRoleId } from '../../../role/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * An authenticate from a client
 * @class
 */
export class AuthenticateRequestFormat implements BalancingFormat<AuthenticateRequest> {
  /**
   * Always a request
   */
  public readonly kind: MessageKindId = MessageKind.REQUEST

  /**
   * Operation code clients send
   */
  public readonly code: number = OperationCode.AUTHENTICATE

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<AuthenticateRequest> = AuthenticateRequest

  /**
   * Which kind of server the request is for
   */
  private readonly role: ServerRoleId

  /**
   * Handles the parameters of the full form
   */
  private readonly credentials: CredentialsFormat = new CredentialsFormat()

  /**
   * @param role which kind of server the request is for
   */
  public constructor(role: ServerRoleId) {
    this.role = role
  }

  /**
   * Reads the token form or the full one
   * @param reader the request's parameters
   */
  public read(reader: ParameterReader): AuthenticateRequest {
    if (this.role === ServerRole.NAME) reader.require(ParameterCode.REGION)

    return AuthenticateRequest.of(
      reader.value(ParameterCode.TOKEN),
      this.credentials.read(reader),
      reader.flag(ParameterCode.LOBBY_STATS) ?? false,
      reader.int(ParameterCode.FLAGS),
      reader.byte(ParameterCode.EXPECTED_PROTOCOL),
    )
  }

  /**
   * Writes whatever the request holds
   * @param packet what to send
   * @param writer the request's parameters
   */
  public write(packet: AuthenticateRequest, writer: ParameterWriter): void {
    writer.value(ParameterCode.TOKEN, packet.token)
    this.credentials.write(packet.credentials, writer)

    writer
      .flag(ParameterCode.LOBBY_STATS, packet.lobbyStats ? true : null)
      .int(ParameterCode.FLAGS, packet.flags)
      .byte(ParameterCode.EXPECTED_PROTOCOL, packet.expectedProtocol)
  }
}
