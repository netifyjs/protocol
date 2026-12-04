import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { JoinRoomInvitationRequest } from '../../../../packet/game/join/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A room invitation from a client
 * @class
 */
export class JoinRoomInvitationRequestFormat implements X2Format<JoinRoomInvitationRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 304

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<JoinRoomInvitationRequest> =
    JoinRoomInvitationRequest

  /**
   * Reads the room, the names and the options
   * @param params the message's parameters
   */
  public read(params: SfsObject): JoinRoomInvitationRequest {
    return JoinRoomInvitationRequest.of(
      params.getNumber('r') ?? -1,
      params.getUtfStringArray('in') ?? [],
      params.getSfsObject('op'),
      params.getNumber('es') ?? 30,
      params.getBool('as') ?? false,
    )
  }

  /**
   * Writes the room, the names, the options and any data
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: JoinRoomInvitationRequest, params: SfsObject): void {
    params
      .putInt('r', packet.room)
      .putUtfStringArray('in', packet.invited)
      .putInt('es', packet.expirySeconds)
      .putBool('as', packet.spectator)

    if (packet.params !== null) params.putSfsObject('op', packet.params)
  }
}
