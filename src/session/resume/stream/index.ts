import {
  ByteBuf,
  DecoderError,
  EncoderError,
  type Channel,
} from '@netifyjs/netify'

import type { PacketCodec } from '../../../protocol/codec/index.ts'
import type { Session } from '../../client/index.ts'
import { SessionOutbound } from '../../client/outbound/index.ts'
import type { ResumeData } from '../log/index.ts'
import type { LaneMode } from '../mode/index.ts'
import type { ResumeSeat } from '../seat/index.ts'
import type { SharedPayload } from '../shared/index.ts'

/**
 * Seat on a TCP connection or WebSocket
 * @class
 */
export class StreamSeat implements ResumeSeat {
  /**
   * Lane for built-in packets
   */
  public readonly control: number

  /**
   * How packets are framed
   */
  public readonly framing: string

  /**
   * The connection
   */
  private readonly channel: Channel

  /**
   * Codec in its pipeline
   */
  private readonly codec: PacketCodec

  /**
   * Writes to the connection
   */
  private readonly outbound: SessionOutbound

  /**
   * @param channel the connection
   * @param codec codec in its pipeline
   */
  public constructor(channel: Channel, codec: PacketCodec) {
    this.control = 0
    this.framing = codec.framed() ? 'websocket' : 'stream'
    this.channel = channel
    this.codec = codec
    this.outbound = new SessionOutbound(channel)
  }

  /**
   * Whether packets can go out
   */
  public get isOpen(): boolean {
    return this.channel.isActive
  }

  /**
   * Streams keep everything in order
   */
  public modeOf(): LaneMode {
    return 'counted'
  }

  /**
   * Turns a packet into what goes on the wire
   * @param packet outbound packet
   */
  public encode(packet: object): ResumeData {
    return this.pack(packet, null)
  }

  /**
   * Reads one packet
   * @param bytes encoded packet
   */
  public decode(bytes: Uint8Array): object {
    const input = ByteBuf.wrap(bytes)
    const packet = this.codec.protocol.decode(input)
    if (packet === null || input.readableBytes > 0) {
      throw new DecoderError('Packet is invalid')
    }

    return packet
  }

  /**
   * Encodes a packet for this connection
   * @param packet packet to send, or null
   * @param bytes the packet already encoded, or null
   */
  public pack(packet: unknown, bytes: Uint8Array | null): ResumeData {
    const { codec } = this
    if (bytes === null && codec.framed()) {
      const raw = codec.encodeRaw(packet)
      if (raw !== null) return raw
    }

    const encoded = bytes ?? codec.protocol.encode(packet)
    if (encoded === null) throw new EncoderError('Packet is unknown')
    if (!codec.framed()) return encoded

    return codec.rawFrame(encoded) ?? encoded
  }

  /**
   * Takes the shared encoding that fits
   * @param payload packet for many sessions
   */
  public share(payload: SharedPayload): ResumeData {
    if (!this.codec.framed()) return payload.bytes

    return payload.raw(this.codec) ?? payload.bytes
  }

  /**
   * Streams have one lane
   */
  public laneOf(): number {
    return 0
  }

  /**
   * Sends an encoded packet
   * @param _lane lane number
   * @param data encoded packet
   */
  public transmit(_lane: number, data: ResumeData): void {
    this.outbound.sendRaw(data)
  }

  /**
   * Sends several encoded packets at once
   * @param _lanes lane of each packet
   * @param list encoded packets
   */
  public transmitMany(
    _lanes: readonly number[],
    list: readonly ResumeData[],
  ): void {
    this.outbound.sendRawMany(list)
  }

  /**
   * Stops reads
   */
  public pause(): void {
    this.channel.pauseReads()
  }

  /**
   * Lets reads go on
   */
  public resume(): void {
    this.channel.resumeReads()
  }

  /**
   * Counts bad packets towards a session
   * @param session session that sits here now
   */
  public claim(session: Session): void {
    session.internals.invalidHits += this.codec.bindInvalid(session.internals)
  }

  /**
   * Hangs up
   */
  public close(): void {
    void this.channel.close()
  }
}
