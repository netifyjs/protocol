/* eslint-disable @typescript-eslint/no-empty-function */

import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { OperationCode } from '../../../../code/operation/index.ts'
import { SetPropertiesResponse } from '../../../../packet/properties/set/response/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../../contract/index.ts'
import type { ParameterReader } from '../../../reader/index.ts'

/**
 * The answer to a property change
 * @class
 */
export class SetPropertiesResponseFormat implements BalancingFormat<SetPropertiesResponse> {
  /**
   * Always a response
   */
  public readonly kind: MessageKindId = MessageKind.RESPONSE

  /**
   * Same code as the request
   */
  public readonly code: number = OperationCode.SET_PROPERTIES

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<SetPropertiesResponse> =
    SetPropertiesResponse

  /**
   * Reads the return code alone
   * @param reader the response's parameters
   */
  public read(reader: ParameterReader): SetPropertiesResponse {
    if (reader.failed) {
      return SetPropertiesResponse.failure(
        reader.returnCode,
        reader.debugMessage,
      )
    }

    return SetPropertiesResponse.success()
  }

  /**
   * Leaves the parameters empty
   */
  public write(): void {}
}
