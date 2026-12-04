import {
  AttributeKey,
  ByteBuf,
  DecoderError,
  EncoderError,
  type Channel,
  type ChannelHandler,
  type HandlerContext,
} from '@netifyjs/netify'

import { PacketCodec } from '../../../codec/index.ts'
import type { PacketCipher } from '../cipher/index.ts'
import { HeaderFlag } from '../header/index.ts'
import type { SmartFox2X } from '../protocol/index.ts'

/**
 * Splits a byte stream into packets and turns packets into frames
 * @class
 */
export class SmartFox2XCodec extends PacketCodec<object> {
  /**
   * Where each connection keeps its key
   */
  private static readonly cipher: AttributeKey<PacketCipher> =
    new AttributeKey<PacketCipher>('netify:protocol:smartfox2x:cipher')

  /**
   * Room a ciphertext may take beyond its payload
   */
  private static readonly padding: number = 16

  /**
   * What the codec speaks
   */
  private readonly protocol: SmartFox2X

  /**
   * Bytes of an oversized message still to throw away
   */
  private dropping: number

  /**
   * @param protocol what the codec speaks
   */
  public constructor(protocol: SmartFox2X) {
    super(protocol)

    this.protocol = protocol
    this.dropping = 0
  }

  /**
   * Makes a connection encrypt everything it sends from now on
   * @param channel the connection
   * @param cipher its key
   */
  public static secure(channel: Channel, cipher: PacketCipher): void {
    channel.attributes.set<PacketCipher>(SmartFox2XCodec.cipher, cipher)
  }

  /**
   * The key a connection encrypts with, or null
   * @param channel the connection
   */
  public static cipherOf(channel: Channel): PacketCipher | null {
    return channel.attributes.get<PacketCipher>(SmartFox2XCodec.cipher)
  }

  /**
   * Frames a packet with the connection's key
   * @param context the connection
   * @param message a packet
   */
  public override write(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    let frame: ByteBuf | null
    try {
      frame = this.frame(context, message)
    } catch (cause) {
      return Promise.reject(new EncoderError('Encoding failed', { cause }))
    }

    return context.write(frame ?? message)
  }

  /**
   * Frames a packet with the connection's key, without a promise
   * @param context the connection
   * @param message a packet
   */
  public override writeSync(
    context: HandlerContext,
    message: unknown,
  ): boolean {
    if (message instanceof ByteBuf) return PacketCodec.pass(context, message)

    let frame: ByteBuf | null
    try {
      frame = this.protocol.pack(
        message,
        SmartFox2XCodec.cipherOf(context.channel),
        true,
      )
    } catch (cause) {
      throw new EncoderError('Encoding failed', { cause })
    }

    if (frame === null) return false
    if (!PacketCodec.pass(context, frame)) context.writeSync(frame.copy())

    return true
  }

  /**
   * Puts the protocol's gate behind this codec
   * @param context the connection
   */
  public handlerAdded(context: HandlerContext): void {
    const gate = this.protocol.gate
    if (gate === null) return

    context.pipeline.addAfter<ChannelHandler>(
      context.name,
      `${context.name}:gate`,
      gate,
    )
  }

  /**
   * Reads every whole packet in the buffer
   * @param context the connection
   * @param input bytes received so far
   * @param out where packets go
   */
  protected override decode(
    context: HandlerContext,
    input: ByteBuf,
    out: object[],
  ): void {
    const limit = this.protocol.maxMessageSize + SmartFox2XCodec.padding

    for (;;) {
      if (this.dropping > 0) {
        const skipped = Math.min(this.dropping, input.readableBytes)
        input.skipBytes(skipped)
        this.dropping -= skipped
        if (this.dropping > 0) return
      }

      if (input.readableBytes < 3) return

      const start = input.readerIndex
      const header = input.getUint8(start)
      const big = (header & HeaderFlag.BIG_SIZED) !== 0
      const prefix = big ? 5 : 3
      if (input.readableBytes < prefix) return

      const size = big ? input.getUint32(start + 1) : input.getUint16(start + 1)
      if (size > limit) {
        if (out.length > 0) return

        input.skipBytes(prefix)
        this.dropping = size
        void context.fireExceptionCaught(
          new DecoderError('Message is too large'),
        )
        continue
      }

      if (input.readableBytes < prefix + size) return

      const body = input.arrayOffset + start + prefix
      input.skipBytes(prefix + size)
      this.push(
        out,
        this.protocol.decode(
          this.protocol.unwrap(
            header,
            input.array.subarray(body, body + size),
            SmartFox2XCodec.cipherOf(context.channel),
          ),
        ),
        start,
      )
    }
  }

  /**
   * A packet as a frame for this connection, or null
   * @param context the connection
   * @param message a packet
   */
  private frame(context: HandlerContext, message: unknown): ByteBuf | null {
    return this.protocol.pack(
      message,
      SmartFox2XCodec.cipherOf(context.channel),
    )
  }
}
