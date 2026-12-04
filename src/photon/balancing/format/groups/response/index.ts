/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../code/operation/index.ts'
import { ChangeGroupsResponse } from '../../../packet/groups/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'

/**
 * The answer to an interest group change
 * @class
 */
export class ChangeGroupsResponseFormat implements BalancingFormat<ChangeGroupsResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.CHANGE_GROUPS

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ChangeGroupsResponse> = ChangeGroupsResponse

  /**
   * Reads the return code alone
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): ChangeGroupsResponse {
    if (reader.failed) {
      return ChangeGroupsResponse.failure(
        reader.returnCode,
        reader.debugMessage,
      )
    }

    return ChangeGroupsResponse.success()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
