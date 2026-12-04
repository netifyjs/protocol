import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { GrantFormat } from '../../shared/grant/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { AuthenticateResponse } from '../../../packet/authenticate/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * The answer to an authenticate
 * @class
 */
export class AuthenticateResponseFormat implements BalancingFormat<AuthenticateResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.AUTHENTICATE

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<AuthenticateResponse> = AuthenticateResponse

  /**
   * Handles everything a grant holds
   */
  private readonly grant: GrantFormat = new GrantFormat()

  /**
   * Reads the grant, or the error
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): AuthenticateResponse {
    if (reader.failed) {
      return AuthenticateResponse.failure(
        reader.returnCode,
        reader.debugMessage,
      )
    }

    return AuthenticateResponse.success(this.grant.read(reader))
  }

  /**
   * Writes the grant
   * @param packet what to send
   * @param writer the response's parameters
   */
  public write(packet: AuthenticateResponse, writer: ParameterWriter): void {
    if (packet.grant !== null) this.grant.write(packet.grant, writer)
  }
}
