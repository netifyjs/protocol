import { ByteBuf, EncoderError, type ReliablePeer } from '@netifyjs/netify'

import { DatagramCodec } from '../../../protocol/datagram/index.ts'
import type { ReliableCodec } from '../../../protocol/reliable/index.ts'
import type { Session } from '../../client/index.ts'
import { LaneModes } from '../lanes/index.ts'
import type { ResumeData } from '../log/index.ts'
import type { LaneMode } from '../mode/index.ts'
import type { ResumeSeat } from '../seat/index.ts'
import type { SharedPayload } from '../shared/index.ts'

/**
 * Seat on a reliable UDP peer
 * @class
 */
export class PeerSeat implements ResumeSeat {
  /**
   * Lane for built-in packets
   */
  public readonly control: number

  /**
   * How packets are framed
   */
  public readonly framing: string

  /**
   * The peer
   */
  private readonly peer: ReliablePeer

  /**
   * Codec on its channel
   */
  private readonly codec: ReliableCodec

  /**
   * @param peer the peer
   * @param codec codec on its channel
   */
  public constructor(peer: ReliablePeer, codec: ReliableCodec) {
    this.control = LaneModes.control(peer, codec.defaultLane)
    this.framing = 'reliable'
    this.peer = peer
    this.codec = codec
  }

  /**
   * Whether packets can go out
   */
  public get isOpen(): boolean {
    return this.peer.state === 'connected' && !this.peer.closing
  }

  /**
   * How packets on a lane are kept track of
   * @param lane lane number
   */
  public modeOf(lane: number): LaneMode {
    return LaneModes.of(this.peer, lane)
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
    return DatagramCodec.packet(this.codec.wire, ByteBuf.wrap(bytes))
  }

  /**
   * Encodes a packet for this connection
   * @param packet packet to send, or null
   * @param bytes the packet already encoded, or null
   */
  public pack(packet: unknown, bytes: Uint8Array | null): ResumeData {
    const encoded = bytes ?? this.codec.wire.encode(packet)
    if (encoded === null) throw new EncoderError('Packet is unknown')

    return encoded
  }

  /**
   * Takes the shared encoding that fits
   * @param payload packet for many sessions
   */
  public share(payload: SharedPayload): ResumeData {
    return payload.bytes
  }

  /**
   * Lane a packet goes out on
   * @param packet packet to send, or null
   * @param data the encoded packet
   */
  public laneOf(packet: unknown, data: ResumeData): number {
    if (packet !== null) return this.codec.laneOf(packet)
    if (!this.codec.hasLanes || typeof data === 'string') {
      return this.codec.defaultLane
    }

    return this.codec.laneForType(this.codec.wire.packetType(data))
  }

  /**
   * Sends an encoded packet
   * @param lane lane number
   * @param data encoded packet
   */
  public transmit(lane: number, data: ResumeData): void {
    this.peer.send(lane, data)
  }

  /**
   * Sends several encoded packets at once
   * @param lanes lane of each packet
   * @param list encoded packets
   */
  public transmitMany(
    lanes: readonly number[],
    list: readonly ResumeData[],
  ): void {
    if (!this.isOpen) return

    for (const [index, data] of list.entries()) {
      this.peer.send(lanes[index] ?? this.control, data)
    }
  }

  /**
   * Peers queue behind a handler by themselves
   */
  public pause(): void {
    return
  }

  /**
   * Peers queue behind a handler by themselves
   */
  public resume(): void {
    return
  }

  /**
   * Hands later packets to a session
   * @param session session that sits here now
   */
  public claim(session: Session): void {
    this.codec.assign(this.peer, session)
  }

  /**
   * Hangs up
   */
  public close(): void {
    this.peer.close()
  }
}
