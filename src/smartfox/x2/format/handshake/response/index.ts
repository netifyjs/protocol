import type { PacketType } from '../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../data/object/index.ts'
import { SfsError } from '../../../packet/error/index.ts'
import { HandshakeResponse } from '../../../packet/handshake/response/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * The server's answer to a handshake
 * @class
 */
export class HandshakeResponseFormat implements X2Format<HandshakeResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 0

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<HandshakeResponse> = HandshakeResponse

  /**
   * Reads the session token and limits, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): HandshakeResponse {
    const error = SfsError.read(params)
    if (error !== null) return HandshakeResponse.failure(error)

    return HandshakeResponse.success(
      params.getUtfString('tk') ?? '',
      params.getNumber('ct') ?? 0,
      params.getNumber('ms') ?? 0,
      params.getBool('aph'),
    )
  }

  /**
   * Writes the session token and limits, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: HandshakeResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params
      .putUtfString('tk', packet.token)
      .putInt('ct', packet.compressionThreshold)
      .putInt('ms', packet.maxMessageSize)

    if (packet.adminPasswordHashed === null) return
    params.putBool('aph', packet.adminPasswordHashed)
  }
}
