import { ByteBuf } from '@netifyjs/netify'

import { DisconnectMessage } from '../../binary/disconnect/index.ts'
import { EventData } from '../../binary/event/index.ts'
import type { BinaryProtocol } from '../../binary/protocol/index.ts'
import { OperationRequest } from '../../binary/request/index.ts'
import { OperationResponse } from '../../binary/response/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { PayloadCipher } from '../../crypto/payload/index.ts'
import { Frame } from '../../frame/index.ts'
import type { MessageFormat } from '../format/index.ts'
import { InitRequest } from '../init/request/index.ts'
import type { PhotonPeer } from '../peer/index.ts'
import { MessageType, type MessageTypeId } from '../type/index.ts'
import { type MessageBody, WireMessage } from '../wire/index.ts'

/**
 * Reads and writes messages as GpBinary frames
 * @class
 */
export class BinaryFormat implements MessageFormat {
  /**
   * First byte of every message but an init request
   */
  public static readonly MAGIC: number = 0xf3

  /**
   * A first byte clients also take
   */
  public static readonly ALTERNATE: number = 0xfd

  /**
   * What a server sends to take a connection
   */
  private static readonly WELCOME: Uint8Array = Uint8Array.of(
    BinaryFormat.MAGIC,
    MessageType.INIT_RESPONSE,
    0,
  )

  /**
   * Where every outgoing body is written first
   */
  private static readonly scratch: ByteBuf = ByteBuf.allocate(1024)

  /**
   * Message types by their number
   */
  private static readonly TYPES: ReadonlyMap<number, MessageTypeId> = new Map<
    number,
    MessageTypeId
  >(
    Object.values<MessageTypeId>(MessageType).map(
      (type: MessageTypeId): [number, MessageTypeId] => [type, type],
    ),
  )

  /**
   * First bytes this end takes
   */
  private readonly magics: readonly number[]

  /**
   * @param magics first bytes this end takes
   */
  private constructor(magics: readonly number[]) {
    this.magics = magics
  }

  /**
   * The format a server reads with
   */
  public static server(): BinaryFormat {
    return new BinaryFormat([BinaryFormat.MAGIC])
  }

  /**
   * The format a client reads with
   */
  public static client(): BinaryFormat {
    return new BinaryFormat([BinaryFormat.MAGIC, BinaryFormat.ALTERNATE])
  }

  /**
   * The message type a number stands for, or null
   * @param value low seven bits of the type byte
   */
  private static typed(value: number): MessageTypeId | null {
    return BinaryFormat.TYPES.get(value) ?? null
  }

  /**
   * The serialiser of a connection that has one
   * @param peer the connection
   */
  private static serialiser(peer: PhotonPeer): BinaryProtocol {
    const serialiser = peer.serialiser
    if (serialiser === null) throw new Error('Protocol is not settled')

    return serialiser
  }

  /**
   * The message inside a frame, or null
   * @param unit a frame, or anything else
   * @param peer the connection it came in on
   */
  public decode(unit: unknown, peer: PhotonPeer): WireMessage | null {
    if (!(unit instanceof Frame)) return null

    const payload = unit.payload
    if (InitRequest.matches(payload)) {
      return WireMessage.of(
        MessageType.INIT,
        InitRequest.parse(payload),
        false,
        unit.delivery,
        unit.channel,
      )
    }

    const reason = this.refusal(payload)
    if (reason !== null) throw new Error(reason)

    const byte = payload[1] ?? 0
    const type = BinaryFormat.typed(byte & ~PayloadCipher.FLAG)
    if (type === null) throw new Error('Message type is unknown')

    const flagged =
      (byte & PayloadCipher.FLAG) !== 0 && type !== MessageType.INIT_RESPONSE
    const body = flagged
      ? BinaryFormat.clear(payload.subarray(PayloadCipher.HEADER_SIZE), peer)
      : payload

    return WireMessage.of(
      type,
      BinaryFormat.read(
        type,
        body,
        flagged ? 0 : PayloadCipher.HEADER_SIZE,
        peer,
      ),
      flagged,
      unit.delivery,
      unit.channel,
    )
  }

  /**
   * The frame for a message, or null
   * @param message what to send
   * @param peer the connection it leaves on
   */
  public encode(message: WireMessage, peer: PhotonPeer): Frame | null {
    if (message.type === MessageType.INIT) {
      const bytes =
        message.body instanceof InitRequest ? message.body.bytes() : null

      return bytes === null
        ? null
        : Frame.of(bytes, message.delivery, message.channel)
    }

    if (message.type === MessageType.INIT_RESPONSE) {
      return Frame.of(BinaryFormat.WELCOME, message.delivery, message.channel)
    }

    const cipher = message.encrypted ? peer.cipher : null
    if (cipher === null && !(message.body instanceof Uint8Array)) {
      return Frame.of(
        BinaryFormat.write(message, peer, true),
        message.delivery,
        message.channel,
      )
    }

    const sealed =
      cipher === null
        ? BinaryFormat.write(message, peer, false)
        : cipher.encrypt(BinaryFormat.write(message, peer, false))

    const payload = new Uint8Array(PayloadCipher.HEADER_SIZE + sealed.length)
    payload[0] = BinaryFormat.MAGIC
    payload[1] = message.type | (cipher === null ? 0 : PayloadCipher.FLAG)
    payload.set(sealed, PayloadCipher.HEADER_SIZE)

    return Frame.of(payload, message.delivery, message.channel)
  }

  /**
   * What's wrong with a message's first bytes, or null
   * @param payload the message, from its magic byte on
   */
  private refusal(payload: Uint8Array): string | null {
    if (payload.length < PayloadCipher.HEADER_SIZE)
      return 'Message is too short'
    if (!this.magics.includes(payload[0] ?? 0)) return 'Magic byte is wrong'

    return null
  }

  /**
   * A flagged body in the clear
   * @param body everything after the message header
   * @param peer the connection it came in on
   */
  private static clear(body: Uint8Array, peer: PhotonPeer): Uint8Array {
    if (peer.cipher !== null) return peer.cipher.decrypt(body)
    if (peer.secure) return body

    throw new Error('Message is encrypted without a key')
  }

  /**
   * What a clear body holds
   * @param type what kind of message it is
   * @param bytes the body in the clear, maybe behind its header
   * @param start where the body begins
   * @param peer the connection it came in on
   */
  private static read(
    type: MessageTypeId,
    bytes: Uint8Array,
    start: number,
    peer: PhotonPeer,
  ): MessageBody {
    if (type === MessageType.INIT_RESPONSE) return null
    if (type === MessageType.RAW_MESSAGE) return bytes.slice(start)
    if (type === MessageType.OPERATION && peer.forwards) {
      return bytes.subarray(start)
    }

    const serialiser = BinaryFormat.serialiser(peer)
    const buffer = ByteBuf.wrap(bytes)
    buffer.skipBytes(start)

    switch (type) {
      case MessageType.OPERATION:
      case MessageType.INTERNAL_REQUEST:
        return serialiser.readRequest(buffer)
      case MessageType.OPERATION_RESPONSE:
      case MessageType.INTERNAL_RESPONSE:
        return serialiser.readResponse(buffer)
      case MessageType.EVENT:
        return serialiser.readEvent(buffer)
      case MessageType.DISCONNECT:
        return serialiser.readDisconnect(buffer)
      case MessageType.MESSAGE:
        return serialiser.readValue(buffer)
      default:
        throw new Error('Message type is unknown')
    }
  }

  /**
   * A message's body in the clear
   * @param message what to send
   * @param headed whether the message header goes in front
   * @param peer the connection it leaves on
   */
  private static write(
    message: WireMessage,
    peer: PhotonPeer,
    headed: boolean,
  ): Uint8Array {
    const body = message.body
    if (body instanceof Uint8Array) return body

    const serialiser = BinaryFormat.serialiser(peer)
    const buffer = BinaryFormat.scratch.clear()
    if (headed) buffer.writeUint8(BinaryFormat.MAGIC).writeUint8(message.type)

    if (body instanceof OperationRequest) {
      serialiser.writeRequest(body, buffer)
    } else if (body instanceof OperationResponse) {
      serialiser.writeResponse(body, buffer)
    } else if (body instanceof EventData) {
      serialiser.writeEvent(body, buffer)
    } else if (body instanceof DisconnectMessage) {
      serialiser.writeDisconnect(body, buffer)
    } else if (body instanceof PhotonValue) {
      serialiser.writeValue(body, buffer)
    } else {
      throw new Error('Message has no body')
    }

    return buffer.readBytes(buffer.readableBytes)
  }
}
