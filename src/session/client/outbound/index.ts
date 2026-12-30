import type { Channel } from '@netifyjs/netify'

import { PacketCodec } from '../../../protocol/codec/index.ts'
import type { Session } from '../session/index.ts'
import type { SessionLink } from '../link/index.ts'

/**
 * Direct outbound staging, batching and flushing for a stream session
 * @class
 */
export class SessionOutbound {
  /**
   * Stream channel packets are written to
   */
  private readonly channel: Channel

  /**
   * Cached sole outbound codec for stream staging, or null
   */
  private directCodec: PacketCodec | null

  /**
   * Pipeline version the cached codec belongs to
   */
  private directVersion: number

  /**
   * @param channel stream channel underneath the session
   */
  public constructor(channel: Channel) {
    this.channel = channel
    this.directCodec = null
    this.directVersion = -1
  }

  /**
   * Delivers a batch of packets through a datagram session link
   * @param session destination session
   * @param link datagram link delivering the batch
   * @param packets ordered packets to deliver
   */
  public static deliverMany(
    session: Session,
    link: SessionLink,
    packets: readonly object[],
  ): void {
    for (const packet of packets) {
      link.deliver(session, packet, null)
    }
  }

  /**
   * Sends a single packet over the stream channel
   * @param packet anything the protocol knows how to encode
   */
  public send(packet: unknown): void {
    const codec = this.resolveDirectCodec()
    if (codec?.sendDirect(this.channel, packet) === true) return

    this.channel.writeAndFlush(packet)
  }

  /**
   * Sends a pre-encoded packet over the stream channel
   * @param packet packet instance for fallback writes
   * @param encoded pre-encoded wire bytes
   */
  public sendEncoded(packet: unknown, encoded: Uint8Array): void {
    const codec = this.resolveDirectCodec()
    if (codec !== null) {
      if (!codec.framed()) {
        this.channel.send(encoded)
        return
      }

      const payload = codec.rawFrame(encoded)
      if (payload !== null) {
        this.channel.queueOutbound(payload)
        this.channel.flushDirect()
        return
      }
    }

    this.channel.writeAndFlush(packet)
  }

  /**
   * Stages a batch of packets and flushes the stream once
   * @param packets ordered packets to encode and deliver
   */
  public sendMany(packets: readonly object[]): void {
    const codec = this.resolveDirectCodec()
    const staged = codec?.stageMany(this.channel, packets) ?? 0
    let allDirect = codec !== null

    for (let index = staged; index < packets.length; index++) {
      const packet = packets[index]
      if (codec?.stageDirect(this.channel, packet) === true) continue

      allDirect = false
      this.channel.write(packet)
    }

    if (allDirect) this.channel.flushDirect()
    else this.channel.flush()
  }

  /**
   * Sends a payload the codec already framed
   * @param data payload for the wire
   */
  public sendRaw(data: Uint8Array | string): void {
    const codec = this.resolveDirectCodec()
    if (codec === null) {
      this.channel.writeAndFlush(this.wrap(data))
      return
    }

    if (data instanceof Uint8Array && !codec.framed()) {
      this.channel.send(data)
      return
    }

    this.channel.queueOutbound(data)
    this.channel.flushDirect()
  }

  /**
   * Sends framed payloads with one flush at the end
   * @param list payloads for the wire
   */
  public sendRawMany(list: readonly (Uint8Array | string)[]): void {
    if (list.length === 0) return

    const codec = this.resolveDirectCodec()
    if (codec === null) {
      for (const data of list) this.channel.write(this.wrap(data))
      this.channel.flush()
      return
    }

    for (const data of list) this.channel.queueOutbound(data)
    this.channel.flushDirect()
  }

  /**
   * Turns a payload into what the pipeline expects
   * @param data payload for the wire
   */
  private wrap(data: Uint8Array | string): unknown {
    const codec = PacketCodec.on(this.channel)
    return codec?.framed() === true ? codec.frameRaw(data) : data
  }

  /**
   * Resolves the cached sole outbound codec for direct staging, or null
   */
  public resolveDirectCodec(): PacketCodec | null {
    const channel = this.channel
    const version = channel.pipeline.version
    if (version !== this.directVersion) {
      const attached = PacketCodec.on(channel)
      this.directCodec = attached?.soleOutbound === true ? attached : null
      this.directVersion = version
    }

    return this.directCodec
  }
}
