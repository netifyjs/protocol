import type { ByteBuf, ChannelHandler } from '@netifyjs/netify'

import { DatagramCodec } from '../datagram/index.ts'
import { PacketGroup } from '../group/index.ts'
import { Handoff, type HandoffOptions } from '../handoff/terms/index.ts'
import { Handshake, type HandshakeOptions } from '../handshake/terms/index.ts'
import { ReliableCodec, type PacketLanes } from '../reliable/index.ts'

/**
 * Which end of the connection a protocol speaks for
 */
export type Role = 'server' | 'client'

/**
 * Writes packets into bytes someone else made room in
 */
export type DirectWriter = {
  /**
   * Most bytes a packet takes written straight in, or -1
   * @param packet what's being sent
   */
  measure(packet: unknown): number

  /**
   * Writes a measured packet and says how many bytes it took, or -1
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  write(packet: unknown, target: Uint8Array, offset: number): number
}

/**
 * A wire protocol, built once and shared by every connection
 * @class
 */
export abstract class Protocol {
  /**
   * Which end this is
   */
  public readonly role: Role

  /**
   * Versions and features it speaks, or null
   */
  private terms: Handshake | null

  /**
   * How players move between shards, or null
   */
  private moves: Handoff | null

  /**
   * @param role which end this is
   */
  protected constructor(role: Role) {
    this.role = role
    this.terms = null
    this.moves = null
  }

  /**
   * Versions and features it speaks, or null
   */
  public get handshake(): Handshake | null {
    return this.terms
  }

  /**
   * How players move between shards, or null
   */
  public get handoff(): Handoff | null {
    return this.moves
  }

  /**
   * Makes every connection agree on a version before any other packet
   * @param options versions and features this end speaks
   */
  public versioned(options: HandshakeOptions): this {
    if (this.terms !== null) throw new Error('Protocol is already versioned')

    const terms = Handshake.of(this.role, options)
    this.reserve()
    this.terms = terms
    return this
  }

  /**
   * Lets players move between shards, carrying their state
   * @param options the shard's link and ports, needed on servers
   */
  public sharded(options: HandoffOptions = {}): this {
    if (this.moves !== null) throw new Error('Protocol is already sharded')

    const moves = Handoff.of(this.role, options)
    this.reserveMoves()
    this.moves = moves
    return this
  }

  /**
   * A fresh pipeline handler for one connection
   */
  public abstract codec(): ChannelHandler

  /**
   * The bytes a packet takes on the wire, or null for anything else
   * @param packet what's being sent
   */
  public abstract encode(packet: unknown): Uint8Array | null

  /**
   * The next whole packet in the buffer, or null, needed for UDP
   * @param input bytes so far
   */
  public decode(input: ByteBuf): object | null {
    throw new Error('Protocol has no decode', { cause: input })
  }

  /**
   * A fresh codec for a UDP channel, one packet per datagram
   */
  public datagram(): DatagramCodec {
    return new DatagramCodec(this)
  }

  /**
   * A fresh codec for a reliable UDP channel, one packet per message
   * @param lanes which lane each packet goes out on
   */
  public reliable(lanes: PacketLanes = {}): ReliableCodec {
    return new ReliableCodec(this, lanes)
  }

  /**
   * Adds the hello, welcome and refusal packets
   */
  protected reserve(): void {
    throw new Error('Protocol has no handshake')
  }

  /**
   * Adds the move and arrive packets
   */
  protected reserveMoves(): void {
    throw new Error('Protocol has no moves')
  }

  /**
   * Writes some packets straight into a socket's outbound bytes, or null
   */
  public straight(): DirectWriter | null {
    return null
  }

  /**
   * An empty group whose broadcasts this protocol encodes
   */
  public group<U>(): PacketGroup<U> {
    return PacketGroup.of<U>(this)
  }
}
