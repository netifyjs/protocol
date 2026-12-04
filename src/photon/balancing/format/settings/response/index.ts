/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ServerSettingsResponse } from '../../../packet/settings/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'

/**
 * The answer to a settings change
 * @class
 */
export class ServerSettingsResponseFormat implements BalancingFormat<ServerSettingsResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.SERVER_SETTINGS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ServerSettingsResponse> =
    ServerSettingsResponse

  /**
   * Reads the return code and message
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): ServerSettingsResponse {
    return ServerSettingsResponse.failure(
      reader.returnCode,
      reader.debugMessage,
    )
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
