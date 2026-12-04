import { ByteBuf } from '@netifyjs/netify'

import type { BinaryProtocol } from '../../binary/protocol/index.ts'
import { Envelope, type PhotonMessage } from '../../envelope/index.ts'
import type { DeliveryMode } from '../../frame/index.ts'
import { Dialect } from '../../message/dialect/index.ts'
import { MessageType, type MessageTypeId } from '../../message/type/index.ts'
import { WireMessage } from '../../message/wire/index.ts'
import { Subprotocol } from '../../websocket/subprotocol/index.ts'

/**
 * One message between shards with its body still in bytes
 * @class
 */
export class Parcel {
  /**
   * The serialiser every shard shares once it's been made, or null
   */
  private static common: BinaryProtocol | null = null

  /**
   * What kind of message it is
   */
  public readonly type: MessageTypeId

  /**
   * The message's content in the clear
   */
  public readonly body: Uint8Array

  /**
   * Channel it travels on
   */
  public readonly channel: number

  /**
   * How it's delivered
   */
  public readonly delivery: DeliveryMode

  /**
   * Whether it's encrypted on the wire
   */
  public readonly encrypted: boolean

  /**
   * Whether the body is written the way the client reads and writes
   */
  public readonly native: boolean

  /**
   * @param type what kind of message it is
   * @param body the message's content in the clear
   * @param channel channel it travels on
   * @param delivery how it's delivered
   * @param encrypted whether it's encrypted on the wire
   * @param native whether the body is written the way the client reads and writes
   */
  private constructor(
    type: MessageTypeId,
    body: Uint8Array,
    channel: number,
    delivery: DeliveryMode,
    encrypted: boolean,
    native: boolean,
  ) {
    this.type = type
    this.body = body
    this.channel = channel
    this.delivery = delivery
    this.encrypted = encrypted
    this.native = native
  }

  /**
   * A message as it crossed the link
   * @param type what kind of message it is
   * @param body the message's content in the clear
   * @param channel channel it travels on
   * @param delivery how it's delivered
   * @param encrypted whether it's encrypted on the wire
   * @param native whether the body is written the way the client reads and writes
   */
  public static of(
    type: MessageTypeId,
    body: Uint8Array,
    channel: number,
    delivery: DeliveryMode,
    encrypted: boolean,
    native: boolean,
  ): Parcel {
    return new Parcel(type, body, channel, delivery, encrypted, native)
  }

  /**
   * The serialiser every shard shares
   */
  public static shared(): BinaryProtocol {
    const known = Parcel.common
    if (known !== null) return known

    const serialiser = Dialect.of(Subprotocol.GP_BINARY_V18)
    if (serialiser === null) throw new Error('Protocol is unknown')

    Parcel.common = serialiser
    return serialiser
  }

  /**
   * The message with its body read
   * @param serialiser what the client reads and writes with, or null
   */
  public open(serialiser: BinaryProtocol | null): Envelope {
    const reader =
      this.native && serialiser !== null ? serialiser : Parcel.shared()

    return Envelope.of<PhotonMessage>(
      this.message(reader),
      this.delivery,
      this.channel,
      this.encrypted,
    )
  }

  /**
   * The message as the message layer sends it, body untouched
   */
  public wire(): WireMessage {
    return WireMessage.of(
      this.type,
      this.body,
      this.encrypted,
      this.delivery,
      this.channel,
    )
  }

  /**
   * Reads the body
   * @param serialiser reads the content
   */
  private message(serialiser: BinaryProtocol): PhotonMessage {
    const content = ByteBuf.wrap(this.body)

    switch (this.type) {
      case MessageType.OPERATION:
        return serialiser.readRequest(content)
      case MessageType.OPERATION_RESPONSE:
        return serialiser.readResponse(content)
      case MessageType.EVENT:
        return serialiser.readEvent(content)
      case MessageType.DISCONNECT:
        return serialiser.readDisconnect(content)
      default:
        throw new RangeError('Message type is unknown')
    }
  }
}
