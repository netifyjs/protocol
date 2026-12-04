import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { SfsObject } from '../../../data/object/index.ts'
import { ExtensionResponse } from '../../../packet/extension/response/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * Extension messages for a client
 * @class
 */
export class ExtensionResponseFormat implements X2Format<ExtensionResponse> {
  /**
   * Always the extension controller
   */
  public readonly controller: number = Controller.EXTENSION

  /**
   * Same id as the request
   */
  public readonly action: number = 13

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ExtensionResponse> = ExtensionResponse

  /**
   * Reads command, parameters and the room if there is one
   * @param params the message's parameters
   */
  public read(params: SfsObject): ExtensionResponse {
    return ExtensionResponse.of(
      params.getUtfString('c') ?? '',
      params.getSfsObject('p') ?? SfsObject.of(),
      params.has('r') ? params.getInt('r') : null,
    )
  }

  /**
   * Writes command, parameters and the room if there is one
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: ExtensionResponse, params: SfsObject): void {
    params.putUtfString('c', packet.command).putSfsObject('p', packet.params)
    if (packet.room !== null) params.putInt('r', packet.room)
  }
}
