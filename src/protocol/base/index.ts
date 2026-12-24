import type { ByteBuf, ChannelHandler, DecoderError } from '@netifyjs/netify'

import { DatagramCodec } from '../datagram/index.ts'
import type { ProtocolDescription } from '../../describe/index.ts'
import {
  PacketGroup,
  type PacketGroupOptions,
} from '../../session/group/index.ts'
import {
  Handoff,
  type HandoffOptions,
} from '../../shards/handoff/terms/index.ts'
import {
  Handshake,
  type HandshakeOptions,
} from '../../session/handshake/terms/index.ts'
import type { PacketCodec } from '../codec/index.ts'
import { InvalidPolicy, type InvalidOptions } from '../invalid/index.ts'
import type { AnyEntity } from '../../sync/any/index.ts'
import type { EntityType } from '../../sync/entity/index.ts'
import { syncFeature } from '../../sync/feature/index.ts'
import type { EntityKinds } from '../../sync/kinds/index.ts'
import { resumeFeature } from '../../session/resume/feature/index.ts'
import { returnFeature } from '../../session/resume/return/index.ts'
import type { ResumeOptions } from '../../session/resume/options/index.ts'
import { ResumeTerms } from '../../session/resume/terms/index.ts'
import { ReliableCodec, type PacketLanes } from '../reliable/index.ts'
import { Rpc, type RpcOptions } from '../../session/rpc/terms/index.ts'
import type { DirectWriter } from '../direct/index.ts'
import type { Role } from '../role/index.ts'
import type { PacketWatcher } from '../watcher/index.ts'

/**
 * A failed read and the settings of the packet it happened in
 */
type PacketFailure = {
  /**
   * What reading the packet threw
   */
  readonly error: unknown

  /**
   * Settings the packet was declared with
   */
  readonly invalid: InvalidOptions
}

/**
 * A wire protocol, built once and shared by every connection
 * @class
 */
export abstract class Protocol {
  /**
   * Default for protocols of your own
   */
  private static readonly defaultLargestFrame: number = 64 * 1024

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
   * How dropped sessions come back, or null
   */
  private resumes: ResumeTerms | null

  /**
   * Entity classes both ends know, or null
   */
  private kinds: EntityKinds | null

  /**
   * Default policy for inbound invalid packets
   */
  public readonly invalid: InvalidPolicy

  /**
   * Whether any registered packet defines an invalid-packet override
   */
  private packetOverrides: boolean

  /**
   * Last failure in a packet with settings of its own, or null
   */
  private failure: PacketFailure | null

  /**
   * Whoever sees packets on their way out, or null
   */
  private seen: readonly PacketWatcher[] | null

  /**
   * @param role which end this is
   * @param invalid optional inbound invalid-packet policy
   */
  protected constructor(role: Role, invalid?: InvalidOptions) {
    this.role = role
    this.terms = null
    this.moves = null
    this.rpcTerms = null
    this.resumes = null
    this.kinds = null
    this.invalid = InvalidPolicy.of(invalid)
    this.packetOverrides = false
    this.failure = null
    this.seen = null
  }

  /**
   * Whoever sees packets on their way out, or null
   */
  public get watchers(): readonly PacketWatcher[] | null {
    return this.seen
  }

  /**
   * Shows every outgoing packet to a watcher
   * @param watcher who wants to see them
   */
  public watch(watcher: PacketWatcher): void {
    this.seen = [...(this.seen ?? []), watcher]
  }

  /**
   * Stops showing packets to a watcher
   * @param watcher who has seen enough
   */
  public unwatch(watcher: PacketWatcher): void {
    const rest = (this.seen ?? []).filter(
      (one: PacketWatcher): boolean => one !== watcher,
    )
    this.seen = rest.length === 0 ? null : rest
  }

  /**
   * Whether invalid inbound frames may be dropped or emitted instead of closed
   */
  public get handlesInvalid(): boolean {
    return this.invalid.action !== 'close' || this.packetOverrides
  }

  /**
   * Policy that covers a failed packet
   * @param error what reading the packet threw
   * @param raw offending frame bytes
   * @param framed whether a stream length header precedes the payload
   */
  public policyFor(
    error: DecoderError,
    raw: Uint8Array,
    framed = true,
  ): InvalidPolicy {
    const failure = this.failure
    if (failure?.error === error) return this.invalid.merge(failure.invalid)
    if (!this.packetOverrides || raw.length === 0) return this.invalid

    const override = this.packetInvalid(raw, framed)
    return override === null ? this.invalid : this.invalid.merge(override)
  }

  /**
   * Marks that at least one registered packet defines an invalid-packet override
   * @param override per-packet invalid options, or null
   */
  protected noteInvalidOverride(override: InvalidOptions | null): void {
    if (override !== null) this.packetOverrides = true
  }

  /**
   * Remembers which packet an error came from
   * @param error what reading the packet threw
   * @param invalid settings the packet was declared with
   */
  protected noteFailure(error: unknown, invalid: InvalidOptions): void {
    this.failure = { error, invalid }
  }

  /**
   * Looks up a per-packet invalid override from offending raw bytes, or null
   * @param _raw offending frame bytes
   * @param _framed whether a stream length header precedes the payload
   */
  protected packetInvalid(
    _raw: Uint8Array,
    _framed: boolean,
  ): InvalidOptions | null {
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
   * How dropped sessions come back, or null
   */
  public get resume(): ResumeTerms | null {
    return this.resumes
  }

  /**
   * Entity classes both ends know, or null
   */
  public get entities(): EntityKinds | null {
    return this.kinds
  }

  /**
   * Most bytes a packet takes
   */
  public get largestFrame(): number {
    return Protocol.defaultLargestFrame
  }

  /**
   * Makes every connection agree on a version before any other packet
   * @param options versions and features this end speaks
   */
  public versioned(options: HandshakeOptions): this {
    if (this.terms !== null) throw new Error('Protocol is already versioned')

    const terms = this.offer(Handshake.of(this.role, options))
    this.reserve()
    this.terms = terms
    return this
  }

  /**
   * Brings players back to their session after a dropped connection
   * @param options how long and how much to keep
   */
  public resumable(options: ResumeOptions = {}): this {
    if (this.resumes !== null) throw new Error('Protocol is already resumable')

    const resumes = ResumeTerms.of(this.role, options)
    const terms = this.terms === null ? null : Protocol.resuming(this.terms)
    this.reserveResume()
    this.terms = terms
    this.resumes = resumes
    return this
  }

  /**
   * Adds a class of entities the server shares with players
   * @param number number on the wire, the same on both ends
   * @param type the entity class
   */
  public entity<E extends AnyEntity>(
    number: number,
    type: EntityType<E>,
  ): this {
    if (this.kinds !== null) {
      this.kinds.add<E>(number, type)
      return this
    }

    const kinds = type.kinds()
    kinds.add<E>(number, type)

    const terms = this.terms?.with(syncFeature) ?? null
    this.reserveSync()
    this.terms = terms
    this.kinds = kinds
    return this
  }

  /**
   * Lets players move between shards, carrying their state
   * @param options shard link and ports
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
   * The bytes a packet takes on the wire, or null
   * @param packet what's being sent
   */
  public abstract encode(packet: unknown): Uint8Array | null

  /**
   * The bytes a packet takes inside an RPC envelope, or null
   * @param packet what's being sent
   */
  public encodeInner(packet: unknown): Uint8Array | null {
    return this.encode(packet)
  }

  /**
   * The next whole packet in the buffer, or null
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
   * @param _bytes encoded wire frame
   */
  public packetType(_bytes: Uint8Array): unknown {
    return null
  }

  /**
   * A fresh codec for a WebSocket, one packet per message
   */
  public websocket(): PacketCodec {
    throw new Error('Protocol has no WebSocket codec')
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
   * Adds the packets that bring sessions back
   */
  protected reserveResume(): void {
    throw new Error('Protocol has no resume')
  }

  /**
   * Registers the packets that carry entities
   */
  protected reserveSync(): void {
    throw new Error('Protocol has no entities')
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

  /**
   * Adds the features this protocol needs itself
   * @param terms what the app offers
   */
  private offer(terms: Handshake): Handshake {
    const resumed = this.resumes === null ? terms : Protocol.resuming(terms)
    return this.kinds === null ? resumed : resumed.with(syncFeature)
  }

  /**
   * Adds what resuming needs to a handshake
   * @param terms versions and features this end speaks
   */
  private static resuming(terms: Handshake): Handshake {
    return terms.with(resumeFeature).with(returnFeature)
  }
}
