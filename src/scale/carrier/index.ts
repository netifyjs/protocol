import { deserialize, serialize } from 'bun:jsc'

import type { Channel, SlotMover } from '@netifyjs/netify'

import type { ScopeKeeper } from '../keeper/index.ts'
import type { Traveller, Tunnel } from '../tunnel/index.ts'

/**
 * One scope as it crosses the link
 */
type Parcel<S> = {
  /**
   * The scope
   */
  readonly scope: string

  /**
   * Its sessions, in the order its state names them
   */
  readonly travellers: readonly Traveller<S>[]

  /**
   * What the keeper packed
   */
  readonly state: Uint8Array
}

/**
 * Everything in one slot as it crosses the link
 */
type Bundle<S> = {
  /**
   * Layout of the bundle
   */
  readonly format: number

  /**
   * The scopes in the slot
   */
  readonly parcels: readonly Parcel<S>[]
}

/**
 * A frozen scope and its sessions
 */
type Frozen = {
  /**
   * The scope
   */
  readonly scope: string

  /**
   * Its sessions
   */
  readonly sessions: readonly Channel[]
}

/**
 * Moves the scopes in a slot, sessions and all, between shards
 * @class
 */
export class ScopeCarrier<S> implements SlotMover {
  /**
   * Layout of bundles this build writes and reads
   */
  private static readonly format: number = 1

  /**
   * The protocol's side
   */
  private readonly keeper: ScopeKeeper

  /**
   * Moves the sessions
   */
  private readonly tunnel: Tunnel<S>

  /**
   * Scopes frozen for a move, by slot
   */
  private readonly frozen: Map<number, readonly Frozen[]>

  /**
   * @param keeper the protocol's side
   * @param tunnel moves the sessions
   */
  public constructor(keeper: ScopeKeeper, tunnel: Tunnel<S>) {
    this.keeper = keeper
    this.tunnel = tunnel
    this.frozen = new Map<number, readonly Frozen[]>()
  }

  /**
   * Packs every scope in a slot and freezes their sessions, or null while one is mid-request
   * @param slot the slot
   */
  public pack(slot: number): Uint8Array | null {
    const scopes = this.keeper.scopesIn(slot).map((scope: string): Frozen => ({
      scope,
      sessions: this.keeper
        .sessionsOf(scope)
        .filter((channel: Channel): boolean => channel.isActive),
    }))
    if (scopes.some((entry: Frozen): boolean => this.isBusy(entry))) return null

    const states = scopes.map<Uint8Array>((entry: Frozen): Uint8Array =>
      this.keeper.pack(entry.scope, entry.sessions),
    )
    const parcels = this.freeze(scopes, states)
    this.frozen.set(slot, scopes)

    const bundle: Bundle<S> = { format: ScopeCarrier.format, parcels }
    return serialize(bundle, { binaryType: 'nodebuffer' })
  }

  /**
   * Rebuilds every scope of a slot here, undoing all of it if one fails
   * @param _slot the slot
   * @param bytes what pack gave
   */
  public unpack(_slot: number, bytes: Uint8Array): void {
    const parcels = ScopeCarrier.read<S>(bytes)
    const admitted: Channel[] = []
    const built: string[] = []
    try {
      for (const parcel of parcels) {
        const sessions = this.tunnel.admit(parcel.travellers)
        admitted.push(...sessions)
        this.keeper.unpack(parcel.scope, parcel.state, sessions)
        built.push(parcel.scope)
      }
    } catch (error) {
      for (const scope of built) this.keeper.forget(scope)
      this.tunnel.dismiss(admitted)
      throw error
    }
  }

  /**
   * Hands frozen sessions to the shard that took the slot
   * @param slot the slot
   * @param to where it went
   */
  public release(slot: number, to: number): void {
    const frozen = this.frozen.get(slot) ?? []
    this.frozen.delete(slot)

    for (const entry of frozen) this.keeper.forget(entry.scope)
    for (const entry of frozen) {
      for (const channel of entry.sessions) this.tunnel.handOver(channel, to)
    }
  }

  /**
   * Lets frozen sessions carry on here
   * @param slot the slot
   */
  public restore(slot: number): void {
    const frozen = this.frozen.get(slot) ?? []
    this.frozen.delete(slot)

    for (const entry of frozen) {
      for (const channel of entry.sessions) this.tunnel.thaw(channel)
    }
  }

  /**
   * Throws a slot's scopes away and closes their players
   * @param slot the slot
   */
  public drop(slot: number): void {
    const frozen = this.frozen.get(slot)
    this.frozen.delete(slot)

    const entries =
      frozen ??
      this.keeper.scopesIn(slot).map((scope: string): Frozen => ({
        scope,
        sessions: this.keeper.sessionsOf(scope),
      }))
    for (const entry of entries) this.keeper.forget(entry.scope)
    for (const entry of entries) {
      for (const channel of entry.sessions) this.tunnel.expel(channel)
    }
  }

  /**
   * Players in a slot
   * @param slot the slot
   */
  public weight(slot: number): number {
    let weight = 0
    for (const scope of this.keeper.scopesIn(slot)) {
      weight += this.keeper.sessionsOf(scope).length
    }

    return weight
  }

  /**
   * Freezes one session, which can't fail for a live one
   * @param channel the connection handlers see
   */
  private travel(channel: Channel): Traveller<S> {
    const traveller = this.tunnel.freeze(channel)
    if (traveller === null) throw new Error('Session is closed')

    return traveller
  }

  /**
   * Whether a scope has a request in flight
   * @param entry the scope and its sessions
   */
  private isBusy(entry: Frozen): boolean {
    if (
      entry.sessions.some((channel: Channel): boolean => channel.isReadPaused)
    ) {
      return true
    }

    return this.keeper.isBusy?.(entry.scope, entry.sessions) ?? false
  }

  /**
   * Freezes every session of a slot, thawing them all again if one fails
   * @param scopes what's in the slot
   * @param states what the keeper packed for each scope
   */
  private freeze(
    scopes: readonly Frozen[],
    states: readonly Uint8Array[],
  ): Parcel<S>[] {
    const done: Channel[] = []

    try {
      return scopes.map<Parcel<S>>(
        (entry: Frozen, index: number): Parcel<S> => ({
          scope: entry.scope,
          travellers: entry.sessions.map<Traveller<S>>(
            (channel: Channel): Traveller<S> => {
              const traveller = this.travel(channel)
              done.push(channel)

              return traveller
            },
          ),
          state: states[index] ?? new Uint8Array(0),
        }),
      )
    } catch (cause) {
      for (const channel of done) this.tunnel.thaw(channel)
      throw cause
    }
  }

  /**
   * The scopes in a bundle, throwing on anything odd
   * @param bytes what pack gave
   */
  private static read<S>(bytes: Uint8Array): readonly Parcel<S>[] {
    let bundle: unknown
    try {
      bundle = deserialize(bytes)
    } catch (cause) {
      throw new Error('Slot is invalid', { cause })
    }

    if (typeof bundle !== 'object' || bundle === null) {
      throw new Error('Slot is invalid')
    }

    if (!('format' in bundle) || bundle.format !== ScopeCarrier.format) {
      throw new Error('Slot format is unknown')
    }

    const parcels = 'parcels' in bundle ? bundle.parcels : null
    if (
      !Array.isArray(parcels) ||
      !parcels.every((parcel: unknown): boolean =>
        ScopeCarrier.isParcel(parcel),
      )
    ) {
      throw new Error('Slot is invalid')
    }

    return parcels as Parcel<S>[]
  }

  /**
   * Whether something decoded looks like a parcel
   * @param value one entry of a bundle
   */
  private static isParcel(value: unknown): boolean {
    if (typeof value !== 'object' || value === null) return false
    if (!('scope' in value && 'travellers' in value && 'state' in value)) {
      return false
    }

    return (
      typeof value.scope === 'string' &&
      Array.isArray(value.travellers) &&
      value.state instanceof Uint8Array
    )
  }
}
