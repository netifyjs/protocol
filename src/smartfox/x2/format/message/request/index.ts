import type { PacketType } from '../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../data/object/index.ts'
import { GenericMessageType } from '../../../packet/message/type/index.ts'
import { GenericMessageRequest } from '../../../packet/message/request/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * Every kind of message a client sends
 * @class
 */
export class GenericMessageRequestFormat implements X2Format<GenericMessageRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 7

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<GenericMessageRequest> =
    GenericMessageRequest

  /**
   * Reads the type and whichever keys came with it
   * @param params the message's parameters
   */
  public read(params: SfsObject): GenericMessageRequest {
    return GenericMessageRequest.of(
      params.getNumber('t') ?? -1,
      params.getUtfString('m') ?? '',
      params.getSfsObject('p'),
      params.getNumber('r'),
      params.getNumber('u'),
      params.getNumber('rc') ??
        params.getUtfString('rc') ??
        params.getIntArray('rc'),
      params.getNumber('rm'),
    )
  }

  /**
   * Writes the type, then the keys in the order its kind uses
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: GenericMessageRequest, params: SfsObject): void {
    params.putByte('t', packet.type)

    switch (packet.type) {
      case GenericMessageType.PRIVATE:
      case GenericMessageType.BUDDY:
        this.recipient(packet, params)
        this.text(packet, params)
        break
      case GenericMessageType.OBJECT:
        this.room(packet, params)
        this.extra(packet, params)
        this.recipient(packet, params)
        break
      default:
        this.room(packet, params)
        this.text(packet, params)
        this.mode(packet, params)
        this.recipient(packet, params)
    }
  }

  /**
   * Writes the room and the sender's own id
   * @param packet what to send
   * @param params the message's parameters
   */
  private room(packet: GenericMessageRequest, params: SfsObject): void {
    if (packet.room !== null) params.putInt('r', packet.room)
    if (packet.user !== null) params.putInt('u', packet.user)
  }

  /**
   * Writes the text and any data sent along
   * @param packet what to send
   * @param params the message's parameters
   */
  private text(packet: GenericMessageRequest, params: SfsObject): void {
    params.putUtfString('m', packet.message)
    this.extra(packet, params)
  }

  /**
   * Writes the data sent along
   * @param packet what to send
   * @param params the message's parameters
   */
  private extra(packet: GenericMessageRequest, params: SfsObject): void {
    if (packet.params !== null) params.putSfsObject('p', packet.params)
  }

  /**
   * Writes how the recipient is named
   * @param packet what to send
   * @param params the message's parameters
   */
  private mode(packet: GenericMessageRequest, params: SfsObject): void {
    if (packet.recipientMode !== null) {
      params.putInt('rm', packet.recipientMode)
    }
  }

  /**
   * Writes the recipient as an int, a string or a list of ints
   * @param packet what to send
   * @param params the message's parameters
   */
  private recipient(packet: GenericMessageRequest, params: SfsObject): void {
    const recipient = packet.recipient
    if (recipient === null) return

    if (typeof recipient === 'number') params.putInt('rc', recipient)
    else if (typeof recipient === 'string') params.putUtfString('rc', recipient)
    else params.putIntArray('rc', recipient)
  }
}
