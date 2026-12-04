import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { SfsObject } from '../../../data/object/index.ts'
import { ExtensionRequest } from '../../../packet/extension/request/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * Extension messages from a client
 * @class
 */
export class ExtensionRequestFormat implements X2Format<ExtensionRequest> {
  /**
   * Always the extension controller
   */
  public readonly controller: number = Controller.EXTENSION

  /**
   * Request id clients send
   */
  public readonly action: number = 13

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ExtensionRequest> = ExtensionRequest

  /**
   * Reads command, room and parameters
   * @param params the message's parameters
   */
  public read(params: SfsObject): ExtensionRequest {
    return ExtensionRequest.of(
      params.getUtfString('c') ?? '',
      params.getSfsObject('p') ?? SfsObject.of(),
      params.getInt('r') ?? -1,
    )
  }

  /**
   * Writes command, room and parameters
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: ExtensionRequest, params: SfsObject): void {
    params
      .putUtfString('c', packet.command)
      .putInt('r', packet.room)
      .putSfsObject('p', packet.params)
  }
}
