import { EncoderError } from '@netifyjs/netify'

import type { PacketCodec } from '../../../protocol/codec/index.ts'
import type { Protocol } from '../../../protocol/index.ts'

/**
 * What one codec class made of a group's packet
 */
export type Framing = {
  /**
   * Codec class it belongs to
   */
  readonly owner: unknown

  /**
   * Raw WebSocket payload, or null
   */
  raw: Uint8Array | string | null | undefined

  /**
   * Pipeline frame its members share
   */
  frame: unknown
}

/**
 * One packet on its way to a group, encoded at most once per codec
 * @class
 */
export class GroupPayload {
  /**
   * What everyone hears, or null
   */
  public readonly packet: object | null

  /**
   * Turns the packet into bytes
   */
  private readonly protocol: Protocol

  /**
   * Packet as the protocol encodes it, or null
   */
  private encoded: Uint8Array | null

  /**
   * What the first codec class made of it, or null
   */
  private first: Framing | null

  /**
   * What any other codec classes made of it, or null
   */
  private others: Map<unknown, Framing> | null

  /**
   * @param protocol turns the packet into bytes
   * @param packet what everyone hears, or null
   * @param encoded packet as the protocol encodes it, or null
   */
  public constructor(
    protocol: Protocol,
    packet: object | null,
    encoded: Uint8Array | null,
  ) {
    this.protocol = protocol
    this.packet = packet
    this.encoded = encoded
    this.first = null
    this.others = null
  }

  /**
   * Packet as the protocol encodes it
   */
  public get bytes(): Uint8Array {
    if (this.encoded !== null) return this.encoded

    const bytes = this.protocol.encode(this.packet)
    if (bytes === null) throw new EncoderError('Packet is unknown')

    this.encoded = bytes
    return bytes
  }

  /**
   * Raw WebSocket payload for a codec, or null
   * @param codec member's codec
   */
  public raw(codec: PacketCodec): Uint8Array | string | null {
    const framing = this.framing(codec)
    if (framing.raw === undefined) framing.raw = this.encodeRaw(codec)

    return framing.raw
  }

  /**
   * Pipeline frame for a codec
   * @param codec member's codec
   */
  public frame(codec: PacketCodec): unknown {
    const framing = this.framing(codec)
    if (framing.frame === undefined) {
      const raw = codec.directFrame() ? this.raw(codec) : null
      framing.frame =
        raw === null ? codec.frame(this.bytes) : codec.frameRaw(raw)
    }

    return framing.frame
  }

  /**
   * What's kept for a codec's class
   * @param codec member's codec
   */
  private framing(codec: PacketCodec): Framing {
    const owner: unknown = codec.constructor
    const first = this.first
    if (first !== null && first.owner === owner) return first

    const known = this.others?.get(owner)
    if (known !== undefined) return known

    const added: Framing = { owner, raw: undefined, frame: undefined }
    if (first === null) {
      this.first = added
      return added
    }

    this.others ??= new Map<unknown, Framing>()
    this.others.set(owner, added)
    return added
  }

  /**
   * Encodes the packet straight into a raw payload where the codec can
   * @param codec member's codec
   */
  private encodeRaw(codec: PacketCodec): Uint8Array | string | null {
    if (
      this.encoded !== null ||
      !codec.directFrame() ||
      codec.protocol !== this.protocol
    ) {
      return codec.rawFrame(this.bytes)
    }

    const raw = codec.encodeRaw(this.packet)
    if (raw === null) throw new EncoderError('Packet is unknown')

    return raw
  }
}
