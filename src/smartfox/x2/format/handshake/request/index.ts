import type { PacketType } from '../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../data/object/index.ts'
import { HandshakeRequest } from '../../../packet/handshake/request/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * The first message of a connection
 * @class
 */
export class HandshakeRequestFormat implements X2Format<HandshakeRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 0

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<HandshakeRequest> = HandshakeRequest

  /**
   * Reads versions and the token of a session to resume
   * @param params the message's parameters
   */
  public read(params: SfsObject): HandshakeRequest {
    return HandshakeRequest.of(
      params.getUtfString('api') ?? '',
      params.getUtfString('cl') ?? '',
      params.getUtfString('rt'),
    )
  }

  /**
   * Writes versions and the token of a session to resume
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: HandshakeRequest, params: SfsObject): void {
    params
      .putUtfString('api', packet.api)
      .putUtfString('cl', packet.client)
      .putBool('bin', true)
    if (packet.reconnectionToken !== null) {
      params.putUtfString('rt', packet.reconnectionToken)
    }
  }
}
