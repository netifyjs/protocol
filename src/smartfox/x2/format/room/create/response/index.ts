import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { SfsArray } from '../../../../data/array/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { Room } from '../../../../entity/room/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { CreateRoomResponse } from '../../../../packet/room/create/response/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A new room, or why it could not be made
 * @class
 */
export class CreateRoomResponseFormat implements X2Format<CreateRoomResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 6

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<CreateRoomResponse> = CreateRoomResponse

  /**
   * Reads the new room, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): CreateRoomResponse {
    const error = SfsError.read(params)
    if (error !== null) return CreateRoomResponse.failure(error)

    return CreateRoomResponse.success(
      Room.fromArray(params.getSfsArray('r') ?? SfsArray.of()),
    )
  }

  /**
   * Writes the new room, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: CreateRoomResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    if (packet.room !== null) params.putSfsArray('r', packet.room.toArray())
  }
}
