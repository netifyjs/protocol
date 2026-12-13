import type { ByteBuf, ChannelHandler } from '@netifyjs/netify'

import { DatagramCodec } from '../datagram/index.ts'
import type { ProtocolDescription } from '../describe/index.ts'
import { PacketGroup, type PacketGroupOptions } from '../group/index.ts'
import { Handoff, type HandoffOptions } from '../handoff/terms/index.ts'
import { Handshake, type HandshakeOptions } from '../handshake/terms/index.ts'
import { InvalidPolicy, type InvalidOptions } from '../invalid/index.ts'
import { ReliableCodec, type PacketLanes } from '../reliable/index.ts'
import { Rpc, type RpcOptions } from '../rpc/terms/index.ts'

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
   * Request and reply RPC settings, or null
   */
  private rpcTerms: Rpc | null

  /**
   * Default policy for inbound invalid packets
   */
  public readonly invalid: InvalidPolicy

  /**
   * Whether any registered packet defines an invalid-packet override
   */
  private packetOverrides: boolean

  /**
   * Override captured during a failed decode, or null
   */
  private failedOverride: InvalidPolicy | null

  /**
   * @param role which end this is
   * @param invalid optional inbound invalid-packet policy
   */
  protected constructor(role: Role, invalid?: InvalidOptions) {
    this.role = role
    this.terms = null
    this.moves = null
    this.rpcTerms = null
    this.invalid = InvalidPolicy.of(invalid)
    this.packetOverrides = false
    this.failedOverride = null
  }

  /**
   * Whether invalid inbound frames may be dropped or emitted instead of closed
   */
  public get handlesInvalid(): boolean {
    return this.invalid.action !== 'close' || this.packetOverrides
  }

  /**
   * Resolves the effective invalid-packet policy for an offending payload
   * @param raw offending frame bytes
   * @param framed whether a stream length header precedes the payload
   */
  public policyFor(raw: Uint8Array, framed = true): InvalidPolicy {
    const noted = this.failedOverride
    this.failedOverride = null
    if (noted !== null) return noted
    if (!this.packetOverrides || raw.length === 0) return this.invalid

    const override = this.packetInvalid(raw, framed)
    return override === null ? this.invalid : this.invalid.merge(override)
  }

  /**
   * Clears any packet override captured during a prior failed decode
   */
  public clearFailurePolicy(): void {
    this.failedOverride = null
  }

  /**
   * Marks that at least one registered packet defines an invalid-packet override
   * @param override per-packet invalid options, or null
   */
  protected noteInvalidOverride(override: InvalidOptions | null): void {
    if (override !== null) this.packetOverrides = true
  }

  /**
   * Records a resolved packet override right before rethrowing a decode error
   * @param override per-packet invalid options
   */
  protected markFailurePolicy(override: InvalidOptions): void {
    this.failedOverride = this.invalid.merge(override)
  }

  /**
   * Looks up a per-packet invalid override from offending raw bytes, or null
   * @param raw offending frame bytes
   * @param framed whether a stream length header precedes the payload
   */
  protected packetInvalid(
    raw: Uint8Array,
    framed: boolean,
  ): InvalidOptions | null {
    if (raw.length === 0 || framed) return null

    return null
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
   * Request and reply RPC settings, or null
   */
  public get calls(): Rpc | null {
    return this.rpcTerms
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
   * Enables correlated request and reply RPC on every connection
   * @param options default timeout and concurrency limits
   */
  public rpc(options: RpcOptions = {}): this {
    if (this.rpcTerms !== null) throw new Error('Protocol already has RPC')

    const calls = Rpc.of(options)
    this.reserveRpc()
    this.rpcTerms = calls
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
   * The bytes a packet takes inside an RPC envelope, or null for anything else
   * @param packet what's being sent
   */
  public encodeInner(packet: unknown): Uint8Array | null {
    return this.encode(packet)
  }

  /**
   * The next whole packet in the buffer, or null, needed for UDP
   * @param input bytes so far
   */
  public decode(input: ByteBuf): object | null {
    throw new Error('Protocol has no decode', { cause: input })
  }

  /**
   * Decodes one packet from an RPC envelope body, or null
   * @param input envelope payload bytes
   */
  public decodeInner(input: ByteBuf): object | null {
    return this.decode(input)
  }

  /**
   * Packet class read from wire header bytes, or null
   * @param bytes encoded wire frame
   */
  public packetType(bytes: Uint8Array): unknown {
    if (bytes.length === 0) return null

    return null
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
   * Adds the internal request and reply RPC envelope packets
   */
  protected reserveRpc(): void {
    throw new Error('Protocol has no RPC')
  }

  /**
   * Writes some packets straight into a socket's outbound bytes, or null
   */
  public straight(): DirectWriter | null {
    return null
  }

  /**
   * An empty group whose broadcasts this protocol encodes
   * @param options group settings
   */
  public group<U>(options?: PacketGroupOptions): PacketGroup<U> {
    return PacketGroup.of<U>(this, options)
  }

  /**
   * Structured introspection summary of this protocol and its packets
   */
  public describe(): ProtocolDescription {
    throw new Error('Protocol has no description')
  }
}
