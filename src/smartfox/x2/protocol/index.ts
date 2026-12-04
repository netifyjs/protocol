import { deflateSync, inflateSync } from 'node:zlib'

import { ByteBuf, DecoderError, type ChannelHandler } from '@netifyjs/netify'

import { FormatRegistry } from '../../../format/index.ts'
import { Protocol, type Role } from '../../../protocol/index.ts'
import { Catalogue } from '../catalogue/index.ts'
import type { PacketCipher } from '../cipher/index.ts'
import { SmartFox2XCodec } from '../codec/index.ts'
import { SfsObject } from '../data/object/index.ts'
import { SfsSerializer } from '../data/serializer/index.ts'
import { DataType, type DataTypeId } from '../data/type/index.ts'
import { Controller, type X2Format } from '../format/contract/index.ts'
import { HeaderFlag } from '../header/index.ts'
import { UnknownMessage } from '../packet/unknown/index.ts'

/**
 * How the protocol is set up
 */
export type SmartFox2XOptions = {
  /**
   * Payload size in bytes above which messages are compressed
   */
  readonly compressionThreshold?: number

  /**
   * Largest message taken in bytes
   */
  readonly maxMessageSize?: number

  /**
   * Largest message taken once unpacked in bytes
   */
  readonly maxInflatedSize?: number
}

/**
 * SmartFoxServer 2X's binary protocol, for either end of a connection
 * @class
 */
export class SmartFox2X extends Protocol {
  /**
   * Where frames bound straight for a socket are written
   */
  private static readonly scratch: ByteBuf = ByteBuf.allocate(1024)

  /**
   * Compression threshold a server announces unless told otherwise
   */
  public static readonly defaultCompressionThreshold: number = 300

  /**
   * Largest message a server takes unless told otherwise
   */
  public static readonly serverMaxMessageSize: number = 4096

  /**
   * Largest message a client takes unless told otherwise
   */
  public static readonly clientMaxMessageSize: number = 16 * 1024 * 1024

  /**
   * Largest unpacked message taken unless told otherwise
   */
  public static readonly defaultMaxInflatedSize: number = 1024 * 1024

  /**
   * Payload size above which the 4 byte size field is used
   */
  private static readonly bigSize: number = 32_767

  /**
   * Room kept in front of an envelope for the frame header
   */
  private static readonly lead: number = 5

  /**
   * Character code of the controller key
   */
  private static readonly CONTROLLER: number = 0x63

  /**
   * Character code of the action key
   */
  private static readonly ACTION: number = 0x61

  /**
   * Character code of the parameters key
   */
  private static readonly PARAMS: number = 0x70

  /**
   * Character code of the datagram counter key
   */
  private static readonly COUNTER: number = 0x69

  /**
   * Character code of the sender key
   */
  private static readonly USER: number = 0x75

  /**
   * Payload size in bytes above which messages are compressed
   */
  public readonly compressionThreshold: number

  /**
   * Largest message taken in bytes
   */
  public readonly maxMessageSize: number

  /**
   * Largest message taken once unpacked in bytes
   */
  public readonly maxInflatedSize: number

  /**
   * Turns objects into bytes and back
   */
  public readonly serializer: SfsSerializer

  /**
   * Goes into each pipeline right after the codec, or null
   */
  public gate: ChannelHandler | null

  /**
   * Messages this end receives, by controller and action
   */
  private readonly inbound: FormatRegistry<number, X2Format>

  /**
   * Messages this end sends, by controller and action
   */
  private readonly outbound: FormatRegistry<number, X2Format>

  /**
   * @param role which end of the connection this is
   * @param options how the protocol is set up
   */
  private constructor(role: Role, options: SmartFox2XOptions) {
    super(role)

    const reason = SmartFox2X.refusal(options)
    if (reason !== null) throw new RangeError(reason)

    this.gate = null

    const catalogue = new Catalogue()
    const server = role === 'server'

    this.compressionThreshold =
      options.compressionThreshold ?? SmartFox2X.defaultCompressionThreshold
    this.maxMessageSize =
      options.maxMessageSize ??
      (server
        ? SmartFox2X.serverMaxMessageSize
        : SmartFox2X.clientMaxMessageSize)
    this.maxInflatedSize =
      options.maxInflatedSize ??
      Math.max(this.maxMessageSize, SmartFox2X.defaultMaxInflatedSize)
    this.serializer = new SfsSerializer()
    this.inbound = new FormatRegistry<number, X2Format>()
    this.outbound = new FormatRegistry<number, X2Format>()

    for (const format of server
      ? catalogue.requests()
      : catalogue.responses()) {
      this.reads(format)
    }

    for (const format of server
      ? catalogue.responses()
      : catalogue.requests()) {
      this.writes(format)
    }
  }

  /**
   * The protocol as a server speaks it
   * @param options how the protocol is set up
   */
  public static server(options: SmartFox2XOptions = {}): SmartFox2X {
    return new SmartFox2X('server', options)
  }

  /**
   * The protocol as a client speaks it
   * @param options how the protocol is set up
   */
  public static client(options: SmartFox2XOptions = {}): SmartFox2X {
    return new SmartFox2X('client', options)
  }

  /**
   * What's wrong with the options, or null
   * @param options what the caller passed in
   */
  private static refusal(options: SmartFox2XOptions): string | null {
    const threshold = options.compressionThreshold ?? 300
    if (!Number.isInteger(threshold) || threshold < 100) {
      return 'Compression threshold is invalid'
    }

    const limit = options.maxMessageSize ?? 4096
    if (!Number.isInteger(limit) || limit <= 0) {
      return 'Message limit is invalid'
    }

    const inflated = options.maxInflatedSize ?? limit
    if (!Number.isInteger(inflated) || inflated < limit) {
      return 'Unpacked message limit is invalid'
    }

    return null
  }

  /**
   * One number for a controller and an action
   * @param controller controller id
   * @param action request, response or event id
   */
  private static key(controller: number, action: number): number {
    return controller * 65_536 + action
  }

  /**
   * Teaches the protocol a message it can receive
   * @param format how the message reads
   */
  public reads(format: X2Format): this {
    this.inbound.add(
      SmartFox2X.key(format.controller, format.action),
      format.type,
      format,
    )

    return this
  }

  /**
   * Teaches the protocol a message it can send
   * @param format how the message writes
   */
  public writes(format: X2Format): this {
    this.outbound.add(
      SmartFox2X.key(format.controller, format.action),
      format.type,
      format,
    )

    return this
  }

  /**
   * A codec for one connection's pipeline
   */
  public override codec(): SmartFox2XCodec {
    return new SmartFox2XCodec(this)
  }

  /**
   * A packet as one unencrypted frame, or null
   * @param packet what to send
   */
  public override encode(packet: unknown): Uint8Array | null {
    const payload = this.payload(packet)

    return payload === null ? null : this.frame(payload)
  }

  /**
   * A packet's envelope as bytes, or null
   * @param packet what to send
   * @param packetId datagram counter, or null
   * @param user id of the sender of a datagram, or null
   */
  public payload(
    packet: unknown,
    packetId: bigint | null = null,
    user: number | null = null,
  ): Uint8Array | null {
    const buffer = this.envelope(
      packet,
      packetId,
      user,
      0,
      ByteBuf.allocate(256),
    )
    if (buffer === null) return null

    return buffer.array.subarray(
      buffer.arrayOffset,
      buffer.arrayOffset + buffer.writerIndex,
    )
  }

  /**
   * A packet as one whole frame in a buffer, or null
   * @param packet what to send
   * @param cipher the connection's key, or null
   * @param lent whether the buffer may be one the next call writes over
   */
  public pack(
    packet: unknown,
    cipher: PacketCipher | null,
    lent = false,
  ): ByteBuf | null {
    const buffer = this.envelope(
      packet,
      null,
      null,
      SmartFox2X.lead,
      lent ? SmartFox2X.scratch.clear() : ByteBuf.allocate(256),
    )
    if (buffer === null) return null

    const size = buffer.writerIndex - SmartFox2X.lead
    if (cipher !== null || size > this.compressionThreshold) {
      const from = buffer.arrayOffset + SmartFox2X.lead

      return ByteBuf.wrap(
        this.frame(buffer.array.subarray(from, from + size), cipher),
      )
    }

    const big = size > SmartFox2X.bigSize
    const start = big ? 0 : 2

    buffer.setUint8(
      start,
      big ? HeaderFlag.BINARY | HeaderFlag.BIG_SIZED : HeaderFlag.BINARY,
    )
    if (big) buffer.setUint32(start + 1, size)
    else buffer.setUint16(start + 1, size)
    buffer.readerIndex = start

    return buffer
  }

  /**
   * Writes a packet's envelope into a buffer, or null
   * @param packet what to send
   * @param packetId datagram counter, or null
   * @param user id of the sender of a datagram, or null
   * @param lead bytes left free in front
   * @param buffer where it goes
   */
  private envelope(
    packet: unknown,
    packetId: bigint | null,
    user: number | null,
    lead: number,
    buffer: ByteBuf,
  ): ByteBuf | null {
    if (typeof packet !== 'object' || packet === null) return null

    const format = this.outbound.typed(packet)
    if (format === null) return null

    const params = SfsObject.of()
    format.write(packet, params)

    buffer.writerIndex = lead
    buffer
      .writeUint8(DataType.SFS_OBJECT)
      .writeInt16(3 + (packetId === null ? 0 : 1) + (user === null ? 0 : 1))

    SmartFox2X.named(buffer, SmartFox2X.CONTROLLER, DataType.BYTE)
    buffer.writeUint8(format.controller & 0xff)
    SmartFox2X.named(buffer, SmartFox2X.ACTION, DataType.SHORT)
    buffer.writeInt16(format.action)
    buffer.writeInt16(1).writeUint8(SmartFox2X.PARAMS)
    this.serializer.writeObject(params, buffer)

    if (packetId !== null) {
      SmartFox2X.named(buffer, SmartFox2X.COUNTER, DataType.LONG)
      buffer.writeInt64(packetId)
    }

    if (user !== null) {
      SmartFox2X.named(buffer, SmartFox2X.USER, DataType.INT)
      buffer.writeInt32(user)
    }

    return buffer
  }

  /**
   * Writes a one letter key and the type of its value
   * @param buffer where it goes
   * @param letter the key's character code
   * @param type wire id of the value
   */
  private static named(
    buffer: ByteBuf,
    letter: number,
    type: DataTypeId,
  ): void {
    buffer.writeInt16(1).writeUint8(letter).writeUint8(type)
  }

  /**
   * Wraps a payload in its header, compressed and encrypted as needed
   * @param payload an envelope as bytes
   * @param cipher the connection's key, or null
   * @param datagram whether it leaves as a datagram
   */
  public frame(
    payload: Uint8Array,
    cipher: PacketCipher | null = null,
    datagram = false,
  ): Uint8Array {
    let header: number = HeaderFlag.BINARY
    let body = payload

    if (body.length > this.compressionThreshold) {
      body = deflateSync(body)
      header |= HeaderFlag.COMPRESSED
    }

    if (cipher !== null) {
      body = cipher.encrypt(body)
      header |= HeaderFlag.ENCRYPTED
    }

    const big = !datagram && body.length > SmartFox2X.bigSize
    const prefix = big ? 5 : 3
    const frame = Buffer.allocUnsafe(prefix + body.length)

    frame[0] = big ? header | HeaderFlag.BIG_SIZED : header
    if (big) frame.writeUInt32BE(body.length, 1)
    else frame.writeUInt16BE(body.length, 1)
    frame.set(body, prefix)

    return frame
  }

  /**
   * The envelope inside a frame's body
   * @param header the frame's first byte
   * @param payload the frame's body
   * @param cipher the connection's key, or null
   */
  public unwrap(
    header: number,
    payload: Uint8Array,
    cipher: PacketCipher | null = null,
  ): SfsObject {
    let body = payload

    if ((header & HeaderFlag.ENCRYPTED) !== 0) {
      if (cipher === null) throw new DecoderError('Cipher is missing')

      body = cipher.decrypt(body)
    }

    if ((header & HeaderFlag.COMPRESSED) !== 0) {
      try {
        body = inflateSync(body, {
          /**
           * Stops a small frame from unpacking into a huge one
           */
          maxOutputLength: this.maxInflatedSize,
        })
      } catch (cause) {
        throw new DecoderError('Decompression failed', { cause })
      }
    }

    return this.serializer.decode(ByteBuf.wrap(body))
  }

  /**
   * The packet an envelope holds
   * @param envelope a decoded message
   */
  public decode(envelope: SfsObject): object {
    const controller = envelope.getByte('c')
    const action = envelope.getShort('a') ?? 13
    const params = envelope.getSfsObject('p') ?? SfsObject.of()
    if (controller === null) throw new Error('Controller is missing')

    const format = this.inbound.keyed(
      SmartFox2X.key(
        controller,
        controller === Controller.EXTENSION ? 13 : action,
      ),
    )

    return format === null
      ? UnknownMessage.of(controller, action, params)
      : format.read(params)
  }
}
