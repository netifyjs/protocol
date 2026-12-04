import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { JoinRoomRequest } from '../../../../packet/room/join/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room join from a client
 * @class
 */
export class JoinRoomRequestFormat implements X2Format<JoinRoomRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 4

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<JoinRoomRequest> = JoinRoomRequest

  /**
   * Reads the room, its password and how to join
   * @param params the message's parameters
   */
  public read(params: SfsObject): JoinRoomRequest {
    return JoinRoomRequest.of(
      params.getNumber('i'),
      params.getUtfString('n'),
      params.getUtfString('p'),
      params.getNumber('rl'),
      params.getBool('sp') ?? false,
    )
  }

  /**
   * Writes the id or else the name, then the optional keys
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: JoinRoomRequest, params: SfsObject): void {
    if (packet.id !== null && packet.id >= 0) params.putInt('i', packet.id)
    else if (packet.name !== null) params.putUtfString('n', packet.name)

    if (packet.password !== null) params.putUtfString('p', packet.password)
    if (packet.roomToLeave !== null) params.putInt('rl', packet.roomToLeave)
    if (packet.spectator) params.putBool('sp', true)
  }
}
