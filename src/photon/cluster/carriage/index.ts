/* eslint-disable @typescript-eslint/no-extraneous-class */
import { ByteBuf } from '@netifyjs/netify'

import { DisconnectMessage } from '../../binary/disconnect/index.ts'
import { EventData } from '../../binary/event/index.ts'
import type { BinaryProtocol } from '../../binary/protocol/index.ts'
import { OperationRequest } from '../../binary/request/index.ts'
import { OperationResponse } from '../../binary/response/index.ts'
import { EnetClosure } from '../../enet/closure/index.ts'
import type { Envelope, PhotonMessage } from '../../envelope/index.ts'
import type { DeliveryMode } from '../../frame/index.ts'
import { MessageType, type MessageTypeId } from '../../message/type/index.ts'
import type { WireMessage } from '../../message/wire/index.ts'
import { TcpFraming } from '../../tcp/framing/index.ts'
import { Parcel } from '../parcel/index.ts'

/**
 * One thing a moved session's shards pass each other
 */
export type Cargo = Parcel | EnetClosure | 'introduction' | 'idle'

/**
 * Messages as bytes between shards, framed like TCP on protocol 1.8
 * @class
 */
export class Carriage {
  /**
   * Where every message is written before it's framed
   */
  private static readonly scratch: ByteBuf = ByteBuf.allocate(1024)

  /**
   * First byte of the note that a session has introduced itself
   */
  public static readonly INTRODUCTION: number = 0x00

  /**
   * First byte of the note that a client's connection ended
   */
  public static readonly FAREWELL: number = 0x01

  /**
   * First byte of the note that a client went quiet
   */
  public static readonly IDLE: number = 0x02

  /**
   * Bytes of a farewell note
   */
  private static readonly FAREWELL_SIZE: number = 3

  /**
   * Bit of the delivery byte that marks an encrypted message
   */
  public static readonly ENCRYPTED: number = 0x80

  /**
   * First byte of a message body
   */
  private static readonly MAGIC: number = 0xf3

  /**
   * Stands in for the first byte of a body written the client's own way
   */
  private static readonly NATIVE: number = 0xf4

  /**
   * Message types that cross between shards, by their number
   */
  private static readonly TYPES: ReadonlyMap<number, MessageTypeId> = new Map<
    number,
    MessageTypeId
  >([
    [MessageType.OPERATION, MessageType.OPERATION],
    [MessageType.OPERATION_RESPONSE, MessageType.OPERATION_RESPONSE],
    [MessageType.EVENT, MessageType.EVENT],
    [MessageType.DISCONNECT, MessageType.DISCONNECT],
  ])

  /**
   * Bytes of a message body before its content
   */
  private static readonly PREFIX: number = 2

  /**
   * The note that a session has introduced itself
   */
  public static introduction(): Uint8Array {
    return Uint8Array.of(Carriage.INTRODUCTION)
  }

  /**
   * The note that a client's connection ended
   * @param closure how it ended
   */
  public static farewell(closure: EnetClosure): Uint8Array {
    return Uint8Array.of(
      Carriage.FAREWELL,
      closure.remote ? 1 : 0,
      closure.reason,
    )
  }

  /**
   * The note that a client went quiet
   */
  public static idle(): Uint8Array {
    return Uint8Array.of(Carriage.IDLE)
  }

  /**
   * One message with its header in front, written the way every shard reads
   * @param envelope what to carry
   */
  public static pack(envelope: Envelope): Uint8Array {
    return Carriage.written(envelope, Parcel.shared(), Carriage.MAGIC)
  }

  /**
   * One message with its header in front, written the way its client reads
   * @param envelope what to carry
   * @param serialiser what the client reads and writes with
   */
  public static native(
    envelope: Envelope,
    serialiser: BinaryProtocol,
  ): Uint8Array {
    return Carriage.written(envelope, serialiser, Carriage.NATIVE)
  }

  /**
   * A message the client wrote with its header in front, body untouched
   * @param message what the client sent
   * @param body its content in the clear
   */
  public static forward(message: WireMessage, body: Uint8Array): Uint8Array {
    return Carriage.framed(
      message.type,
      body,
      message.channel,
      message.delivery | (message.encrypted ? Carriage.ENCRYPTED : 0),
      Carriage.NATIVE,
    )
  }

  /**
   * One message serialised and framed
   * @param envelope what to carry
   * @param serialiser writes the content
   * @param lead first byte of the body
   */
  private static written(
    envelope: Envelope,
    serialiser: BinaryProtocol,
    lead: number,
  ): Uint8Array {
    const body = Carriage.scratch.clear()
    const type = Carriage.write(envelope.message, body, serialiser)

    return Carriage.framed(
      type,
      body.array.subarray(
        body.arrayOffset + body.readerIndex,
        body.arrayOffset + body.writerIndex,
      ),
      envelope.channel,
      envelope.delivery | (envelope.encrypted ? Carriage.ENCRYPTED : 0),
      lead,
    )
  }

  /**
   * A header and a body as one frame
   * @param type what kind of message it is
   * @param content the message's content
   * @param channel channel it travels on
   * @param flags delivery and whether it's encrypted
   * @param lead first byte of the body
   */
  private static framed(
    type: number,
    content: Uint8Array,
    channel: number,
    flags: number,
    lead: number,
  ): Uint8Array {
    const size = TcpFraming.HEADER + Carriage.PREFIX + content.length
    const bytes = new Uint8Array(size)

    bytes[0] = TcpFraming.MAGIC
    bytes[1] = size >>> 24
    bytes[2] = size >>> 16
    bytes[3] = size >>> 8
    bytes[4] = size
    bytes[5] = channel
    bytes[6] = flags
    bytes[7] = lead
    bytes[8] = type
    bytes.set(content, TcpFraming.HEADER + Carriage.PREFIX)

    return bytes
  }

  /**
   * Everything a run of bytes carries, in order
   * @param bytes whole messages and notes
   */
  public static unpack(bytes: Uint8Array): Cargo[] {
    const cargo: Cargo[] = []
    let offset = 0

    while (offset < bytes.length) {
      if (bytes[offset] === Carriage.INTRODUCTION) {
        cargo.push('introduction')
        offset += 1
        continue
      }

      if (bytes[offset] === Carriage.IDLE) {
        cargo.push('idle')
        offset += 1
        continue
      }

      if (bytes[offset] === Carriage.FAREWELL) {
        cargo.push(Carriage.ending(bytes.subarray(offset)))
        offset += Carriage.FAREWELL_SIZE
        continue
      }

      const size =
        bytes[offset] === TcpFraming.MAGIC && offset + 5 <= bytes.length
          ? Carriage.size(bytes, offset + 1)
          : 0
      if (
        size < TcpFraming.HEADER + Carriage.PREFIX ||
        offset + size > bytes.length
      ) {
        throw new RangeError('Message is malformed')
      }

      cargo.push(Carriage.read(bytes, offset, size))
      offset += size
    }

    return cargo
  }

  /**
   * The length field of a frame
   * @param bytes whole messages and notes
   * @param at where the field starts
   */
  private static size(bytes: Uint8Array, at: number): number {
    return (
      (((bytes[at] ?? 0) << 24) |
        ((bytes[at + 1] ?? 0) << 16) |
        ((bytes[at + 2] ?? 0) << 8) |
        (bytes[at + 3] ?? 0)) >>>
      0
    )
  }

  /**
   * The ending a farewell note carries
   * @param note the note and whatever follows it
   */
  private static ending(note: Uint8Array): EnetClosure {
    if (note.length < Carriage.FAREWELL_SIZE) {
      throw new RangeError('Message is malformed')
    }

    const reason = note[2] ?? 0

    return note[1] === 1
      ? EnetClosure.remote(reason)
      : EnetClosure.local(reason)
  }

  /**
   * Writes a message's content and gives its type
   * @param message what to carry
   * @param buffer where the content goes
   * @param serialiser writes the content
   */
  private static write(
    message: PhotonMessage,
    buffer: ByteBuf,
    serialiser: BinaryProtocol,
  ): number {
    if (message instanceof OperationRequest) {
      serialiser.writeRequest(message, buffer)
      return MessageType.OPERATION
    }

    if (message instanceof OperationResponse) {
      serialiser.writeResponse(message, buffer)
      return MessageType.OPERATION_RESPONSE
    }

    if (message instanceof EventData) {
      serialiser.writeEvent(message, buffer)
      return MessageType.EVENT
    }

    if (message instanceof DisconnectMessage) {
      serialiser.writeDisconnect(message, buffer)
      return MessageType.DISCONNECT
    }

    throw new Error('Message has no body')
  }

  /**
   * The message in one whole frame, body unread
   * @param bytes whole messages and notes
   * @param start where the frame begins
   * @param size bytes the frame takes
   */
  private static read(bytes: Uint8Array, start: number, size: number): Parcel {
    const flags = bytes[start + 6] ?? 0
    const type = Carriage.TYPES.get(bytes[start + 8] ?? 0)
    if (type === undefined) throw new RangeError('Message type is unknown')

    return Parcel.of(
      type,
      bytes.subarray(start + TcpFraming.HEADER + Carriage.PREFIX, start + size),
      bytes[start + 5] ?? 0,
      TcpFraming.delivery(flags & ~Carriage.ENCRYPTED) satisfies DeliveryMode,
      (flags & Carriage.ENCRYPTED) !== 0,
      bytes[start + 7] === Carriage.NATIVE,
    )
  }
}
