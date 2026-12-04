import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { RoomSettingsFormat } from '../../../../format/settings/index.ts'
import { CreateRoomRequest } from '../../../../packet/room/create/request/index.ts'
import { CreateRoomRequestFormat } from '../../../../format/room/create/request/index.ts'
import { CreateSFSGameRequest } from '../../../../packet/game/create/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A game creation from a client
 * @class
 */
export class CreateSFSGameRequestFormat implements X2Format<CreateSFSGameRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 302

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<CreateSFSGameRequest> = CreateSFSGameRequest

  /**
   * Handles the keys shared with a plain room
   */
  private readonly create: CreateRoomRequestFormat =
    new CreateRoomRequestFormat()

  /**
   * Handles the keys a game adds
   */
  private readonly settings: RoomSettingsFormat = new RoomSettingsFormat()

  /**
   * Reads the room keys and the game keys beside them
   * @param params the message's parameters
   */
  public read(params: SfsObject): CreateSFSGameRequest {
    return CreateSFSGameRequest.of(this.create.read(params).settings)
  }

  /**
   * Writes a create without a join, then the game keys
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: CreateSFSGameRequest, params: SfsObject): void {
    this.create.write(CreateRoomRequest.of(packet.settings), params)

    this.settings.writeGame(
      packet.settings.game ?? RoomSettingsFormat.game(),
      params,
    )
  }
}
