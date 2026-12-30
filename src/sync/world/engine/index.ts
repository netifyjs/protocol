import type { Protocol } from '../../../protocol/index.ts'
import type { Session } from '../../../session/client/index.ts'
import { SyncClock } from '../../clock/index.ts'
import type { AnyEntity } from '../../any/index.ts'
import type { EntityKinds } from '../../kinds/index.ts'
import { SyncArena } from '../arena/index.ts'
import { WorldEntry } from '../entry/index.ts'
import { SyncFrame } from '../frame/index.ts'
import { SyncGrid } from '../grid/index.ts'
import type { WorldObserver } from '../observer/index.ts'
import type { SyncWorldOptions, WatchOptions } from '../options/index.ts'
import { WorldPart } from '../part/index.ts'
import type { SyncPoint } from '../point/index.ts'
import { Sightline } from '../sightline/index.ts'

/**
 * Keeps a world's entities and packs their changes
 * @class
 */
export class WorldEngine {
  /**
   * Default width of a square
   */
  private static readonly defaultCell: number = 100

  /**
   * Bytes packed for the current tick
   */
  public readonly arena: SyncArena

  /**
   * Frame being packed
   */
  public readonly frame: SyncFrame

  /**
   * Entities by number
   */
  public readonly entries: Map<number, WorldEntry>

  /**
   * Entities added since the last tick
   */
  public readonly arrived: WorldEntry[]

  /**
   * Entities deleted since the last tick
   */
  public readonly departed: WorldEntry[]

  /**
   * Entities that changed since the last tick
   */
  public readonly dirty: WorldEntry[]

  /**
   * Entities by position, or null
   */
  public readonly grid: SyncGrid | null

  /**
   * Entity classes both ends know
   */
  public readonly kinds: EntityKinds

  /**
   * Views by session
   */
  public readonly viewers: Map<Session, Sightline>

  /**
   * Hear about ticks and frames
   */
  public readonly observers: Set<WorldObserver>

  /**
   * Time observers took this tick in ms
   */
  public watched: number

  /**
   * Where an entity stands, or null
   */
  private readonly at: ((entity: AnyEntity) => SyncPoint | null) | null

  /**
   * Which tick it is
   */
  private readonly clock: SyncClock

  /**
   * Called after each tick
   */
  private readonly listeners: Set<(time: number) => void>

  /**
   * Moment the world opened
   */
  private readonly opened: number

  /**
   * World time of the newest tick in ms
   */
  private elapsed: number

  /**
   * Looks around so far
   */
  private looks: number

  /**
   * Number of the next entity
   */
  private nextId: number

  /**
   * What went wrong this tick
   */
  private readonly failures: unknown[]

  /**
   * @param kinds entity classes both ends know
   * @param options how the world is set up
   */
  private constructor(kinds: EntityKinds, options: SyncWorldOptions) {
    this.arena = new SyncArena()
    this.frame = new SyncFrame()
    this.entries = new Map<number, WorldEntry>()
    this.arrived = []
    this.departed = []
    this.dirty = []
    this.at = options.at ?? null
    this.grid =
      this.at === null
        ? null
        : new SyncGrid(options.cell ?? WorldEngine.defaultCell)
    this.kinds = kinds
    this.clock = new SyncClock()
    this.listeners = new Set<(time: number) => void>()
    this.opened = performance.now()
    this.elapsed = 0
    this.viewers = new Map<Session, Sightline>()
    this.observers = new Set<WorldObserver>()
    this.watched = 0
    this.looks = 0
    this.nextId = 1
    this.failures = []
  }

  /**
   * Opens an empty world
   * @param protocol server protocol with entities on it
   * @param options how the world is set up
   */
  public static of(protocol: Protocol, options: SyncWorldOptions): WorldEngine {
    const { entities } = protocol
    if (entities === null) throw new Error('Protocol has no entities')

    const reason = WorldEngine.refusal(protocol, options)
    if (reason !== null) throw new Error(reason)

    return new WorldEngine(entities, options)
  }

  /**
   * How many entities are in it
   */
  public get size(): number {
    return this.entries.size
  }

  /**
   * How many players look at it
   */
  public get watching(): number {
    return this.viewers.size
  }

  /**
   * Tick that carries the next changes
   */
  public get now(): number {
    return this.clock.now
  }

  /**
   * World time of the newest tick in ms
   */
  public get time(): number {
    return this.elapsed
  }

  /**
   * Calls back after each tick
   * @param listener called with the world time
   */
  public onTick(listener: (time: number) => void): () => void {
    this.listeners.add(listener)

    return (): void => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Finds an entity by id, or null
   * @param id the entity's id
   */
  public get(id: number): AnyEntity | null {
    return this.entries.get(id)?.entity ?? null
  }

  /**
   * Whether an entity is in it
   * @param entity the entity
   */
  public has(entity: AnyEntity): boolean {
    return this.entries.get(entity.id)?.entity === entity
  }

  /**
   * Every entity in it
   */
  public *all(): IterableIterator<AnyEntity> {
    for (const entry of this.entries.values()) yield entry.entity
  }

  /**
   * Puts an entity in
   * @param entity the entity
   */
  public add<E extends AnyEntity>(entity: E): E {
    const kind = this.kinds.of(entity)
    if (kind === null) throw new Error('Entity is unknown')
    if (entity.sync.isPlaced) throw new Error('Entity is already in a world')

    const id = this.nextId++
    entity.sync.place(id, this.clock)

    const entry = new WorldEntry(entity, kind, id)
    this.entries.set(id, entry)
    this.arrived.push(entry)
    return entity
  }

  /**
   * Takes an entity out
   * @param entity the entity
   */
  public delete(entity: AnyEntity): boolean {
    const entry = this.entries.get(entity.id)
    if (entry?.entity !== entity) return false

    entry.gone = true
    entity.sync.lift()
    this.entries.delete(entry.id)
    entry.square?.remove(entry)
    this.departed.push(entry)
    return true
  }

  /**
   * Whether a player's client can show entities
   * @param session the player
   */
  public supports(session: Session): boolean {
    const entities = session.protocol?.entities ?? null
    return (
      entities !== null &&
      session.internals.syncs &&
      this.kinds.matches(entities)
    )
  }

  /**
   * Starts sending a player what they can see, instead of any world before
   * @param session the player
   * @param options what they get to see
   */
  public watch(session: Session, options: WatchOptions): Sightline {
    const { protocol } = session
    if (protocol === null || !this.supports(session)) {
      throw new Error('Client has no entities')
    }

    if (options.near !== undefined && this.grid === null) {
      throw new Error('World has no positions')
    }

    const before = session.internals.viewer
    const viewer = new Sightline(this, session, protocol, options)
    before?.part()
    this.viewers.set(session, viewer)
    return viewer
  }

  /**
   * Clears a player's view
   * @param session the player
   */
  public unwatch(session: Session): boolean {
    const viewer = this.viewers.get(session)
    if (viewer === undefined) return false

    this.viewers.delete(session)
    viewer.end()
    return true
  }

  /**
   * Sends every player what changed since the last tick
   */
  public tick(): void {
    const tick = this.clock.now
    const now = performance.now()
    this.clock.now = tick + 1
    this.elapsed = Math.round(now - this.opened)
    this.arena.start(0)
    this.settle(tick)
    if (this.viewers.size > 0) this.sweep(tick)

    for (const viewer of this.viewers.values()) {
      if (!viewer.isActive) {
        this.viewers.delete(viewer.session)
        continue
      }

      try {
        viewer.look(tick)
        viewer.send(tick, now)
      } catch (error) {
        this.fail(error)
      }
    }

    this.arrived.length = 0
    this.departed.length = 0
    if (this.observers.size > 0) {
      this.report(performance.now() - now - this.watched)
      this.watched = 0
    }

    this.announce()

    const [failure] = this.failures.splice(0)
    if (failure !== undefined) {
      throw new Error('Tick failed', { cause: failure })
    }
  }

  /**
   * Keeps an error for the end of the tick
   * @param error what went wrong
   */
  public fail(error: unknown): void {
    this.failures.push(error)
  }

  /**
   * Tells observers a tick went out
   * @param duration how long it took in ms
   */
  private report(duration: number): void {
    for (const observer of this.observers) {
      try {
        observer.ticked(duration)
      } catch (error) {
        this.fail(error)
      }
    }
  }

  /**
   * Tells listeners the world time
   */
  private announce(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.elapsed)
      } catch (error) {
        this.fail(error)
      }
    }
  }

  /**
   * Numbers a player's look around
   */
  public nextLook(): number {
    this.looks += 1
    return this.looks
  }

  /**
   * Where an entity stands, or null
   * @param entity the entity
   */
  public locate(entity: AnyEntity): SyncPoint | null {
    return this.at?.(entity) ?? null
  }

  /**
   * Packs every field of an entity once a tick
   * @param entry the entity
   * @param tick the current tick
   */
  public packWhole(entry: WorldEntry, tick: number): number {
    if (entry.wholeTick === tick) return entry.wholeSize

    const { arena } = this
    entry.wholeAt = arena.length
    arena.varUint(entry.kind.number)
    entry.kind.writeAll(entry.record, arena)
    entry.wholeSize = arena.length - entry.wholeAt
    entry.wholeTick = tick
    return entry.wholeSize
  }

  /**
   * Packs what changed on an entity, once for everyone at the same tick
   * @param entry the entity
   * @param since tick the client is at
   * @param tick the current tick
   */
  public packSince(entry: WorldEntry, since: number, tick: number): number {
    if (entry.partTick !== tick || entry.partSince !== since) {
      this.repack(entry, since, tick)
    }

    return entry.partSize
  }

  /**
   * Packs what changed on an entity unless a packed update still fits
   * @param entry the entity
   * @param since tick the client is at
   * @param tick the current tick
   */
  private repack(entry: WorldEntry, since: number, tick: number): void {
    const { record } = entry
    const newest = record.latest - 1
    const from = since >= record.previous ? newest : since
    if (entry.partTick === tick) {
      if (entry.partSince === from) return

      const spare = entry.spare ?? new WorldPart()
      entry.spare = spare
      if (from === newest || spare.tick !== tick || spare.since !== newest) {
        spare.swap(entry)
        if (entry.partTick === tick && entry.partSince === from) return
      }
    }

    const { arena } = this
    entry.partAt = arena.length
    arena.uint8(0)
    entry.partMask = entry.kind.writeSince(record, from, arena)
    entry.partSize = arena.length - entry.partAt
    entry.partTick = tick
    entry.partSince = from
  }

  /**
   * Lists what changed
   * @param tick the current tick
   */
  private sweep(tick: number): void {
    const { dirty } = this
    dirty.length = 0
    for (const entry of this.entries.values()) {
      if (entry.record.latest >= tick) dirty.push(entry)
    }
  }

  /**
   * Puts every entity in the square it stands in
   * @param tick the current tick
   */
  private settle(tick: number): void {
    const { grid } = this
    if (grid === null) return

    for (const entry of this.entries.values()) {
      grid.place(entry, this.locate(entry.entity))
    }

    grid.tidy(tick)
  }

  /**
   * What's wrong with a world, or null
   * @param protocol server protocol
   * @param options how the world is set up
   */
  private static refusal(
    protocol: Protocol,
    options: SyncWorldOptions,
  ): string | null {
    if (protocol.role !== 'server') return 'Protocol is not for servers'

    const { cell } = options
    if (cell === undefined) return null
    if (options.at === undefined) return 'Cell needs positions'

    return Number.isFinite(cell) && cell > 0 ? null : 'Cell is invalid'
  }
}
