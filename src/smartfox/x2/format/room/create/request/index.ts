import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { RoomSettingsFormat } from '../../../../format/settings/index.ts'
import { CreateRoomRequest } from '../../../../packet/room/create/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room creation from a client
 * @class
 */
export class CreateRoomRequestFormat implements X2Format<CreateRoomRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 6

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<CreateRoomRequest> = CreateRoomRequest

  /**
   * Handles the keys that describe the room
   */
  private readonly settings: RoomSettingsFormat = new RoomSettingsFormat()

  /**
   * Reads the settings and the join options
   * @param params the message's parameters
   */
  public read(params: SfsObject): CreateRoomRequest {
    return CreateRoomRequest.of(
      this.settings.read(params),
      params.getBool('aj') ?? false,
      params.getNumber('rl'),
    )
  }

  /**
   * Writes the settings, then the join options
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: CreateRoomRequest, params: SfsObject): void {
    this.settings.write(packet.settings, params)

    params.putBool('aj', packet.autoJoin)
    if (packet.roomToLeave !== null) params.putInt('rl', packet.roomToLeave)
  }
}
