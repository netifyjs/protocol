import { DecoderError } from '@netifyjs/netify/errors'

import { BrowserBinaryReader } from '../../../browser/binary/codec/reader/index.ts'
import type { Seen, State } from '../../../control/index.ts'
import type { AnyEntity } from '../../../sync/any/index.ts'
import type { EntityKind } from '../../../sync/kind/index.ts'
import type { EntityKinds } from '../../../sync/kinds/index.ts'
import { HeadReader } from '../../../sync/head/index.ts'
import { SyncOperation } from '../../../sync/operation/index.ts'
import type { FrameStamp } from '../../../sync/stamp/index.ts'
import { SeenFrames } from '../frames/index.ts'
import { EntityListeners, type EntityNews } from '../listeners/index.ts'
import type { LeaveReason } from '../reason/index.ts'
import { ClientEntities } from '../view/index.ts'
import { EntityShadow } from '../shadow/index.ts'

/**
 * Entity that went away
 */
type EntityGrave = {
  /**
   * Its class, or null for one that never got here
   */
  readonly kind: EntityKind | null

  /**
   * Tick it went away
   */
  readonly tick: number
}

/**
 * Keeps the client's copies up to date
 * @class
 */
export class EntityStore {
  /**
   * Who wants to know
   */
  public readonly listeners: EntityListeners

  /**
   * What the app reads them through
   */
  public readonly view: ClientEntities

  /**
   * Copies by number
   */
  public readonly entities: Map<number, AnyEntity>

  /**
   * Entity classes both ends know
   */
  private readonly kinds: EntityKinds

  /**
   * What's known about each entity
   */
  private readonly shadows: Map<number, EntityShadow>

  /**
   * Gone entities an old frame may still mention
   */
  private readonly graves: Map<number, EntityGrave>

  /**
   * Reads frames
   */
  private readonly reader: BrowserBinaryReader

  /**
   * Reads who each part of a frame is about
   */
  private readonly head: HeadReader

  /**
   * Frames received so far
   */
  private readonly frames: SeenFrames

  /**
   * What to tell listeners after the frame
   */
  private news: EntityNews[]

  /**
   * Which view the copies are from
   */
  private epoch: number

  /**
   * Times it started over
   */
  private starts: number

  /**
   * Newest tick so far
   */
  private newest: number

  /**
   * World time of the newest tick
   */
  private clock: number

  /**
   * Newest input the server has applied
   */
  private applied: number

  /**
   * Oldest tick the server still waits for
   */
  private floor: number

  /**
   * @param kinds entity classes both ends know
   */
  public constructor(kinds: EntityKinds) {
    this.listeners = new EntityListeners()
    this.view = new ClientEntities(this)
    this.entities = new Map<number, AnyEntity>()
    this.kinds = kinds
    this.shadows = new Map<number, EntityShadow>()
    this.graves = new Map<number, EntityGrave>()
    this.reader = new BrowserBinaryReader('big')
    this.head = new HeadReader()
    this.frames = new SeenFrames()
    this.news = []
    this.epoch = 0
    this.starts = 0
    this.newest = 0
    this.clock = 0
    this.applied = 0
    this.floor = 0
  }

  /**
   * Newest tick so far
   */
  public get tick(): number {
    return this.newest
  }

  /**
   * Number of the view, higher each time it starts over
   */
  public get views(): number {
    return this.starts
  }

  /**
   * World time of the newest tick in ms
   */
  public get time(): number {
    return this.clock
  }

  /**
   * Newest input the server has applied, or 0
   */
  public get turn(): number {
    return this.applied
  }

  /**
   * What to tell the server it has
   * @param frame frame to confirm, the newest one by default
   */
  public seen(frame: number = this.frames.last): Seen {
    return this.frames.seen(frame, this.epoch, this.floor)
  }

  /**
   * Forgets everything
   * @param reason why the entities went away
   */
  public clear(reason: LeaveReason): void {
    this.wipe(reason)
    this.report()
  }

  /**
   * Forgets everything and leaves the news for later
   * @param reason why the entities went away
   */
  private wipe(reason: LeaveReason): void {
    for (const entity of this.entities.values()) {
      this.news.push({ entity, fields: null, reason })
    }

    this.entities.clear()
    this.shadows.clear()
    this.graves.clear()
    this.frames.clear()
    this.starts += 1
    this.newest = 0
    this.floor = 0
  }

  /**
   * Starts over on a new session
   */
  public restart(): void {
    this.clear('closed')
    this.epoch = 0
    this.applied = 0
  }

  /**
   * Takes a frame in and returns its number, or null if it's from an old view
   * @param state the frame
   */
  public apply(state: State): number | null {
    const { reader } = this
    reader.begin(state.body, 0, state.body.length)
    try {
      const stamp = this.frames.read(reader)
      if (stamp === null || !this.admit(stamp)) return null

      this.head.start()
      while (reader.remaining > 0) this.read(stamp.tick)

      this.settle(stamp)
      return stamp.frame
    } finally {
      reader.reset()
    }
  }

  /**
   * Whether a frame still counts
   * @param stamp when it's from
   */
  private admit(stamp: FrameStamp): boolean {
    if (stamp.epoch < this.epoch) return false

    if (stamp.epoch > this.epoch) {
      this.epoch = stamp.epoch
      this.wipe('hidden')
    }

    return stamp.tick >= this.floor
  }

  /**
   * Takes note of a frame once it's read
   * @param stamp when it's from
   */
  private settle(stamp: FrameStamp): void {
    if (stamp.frame > 0) this.frames.add(stamp)
    else this.frames.follow(stamp)

    if (stamp.tick >= this.newest) this.clock = stamp.time

    this.newest = Math.max(this.newest, stamp.tick)
    this.applied = Math.max(this.applied, stamp.turn)
    this.raise(stamp.tick - stamp.behind)
    this.report()
    if (stamp.tick > 0) this.listeners.tellTick(stamp.tick)
  }

  /**
   * Reads what a frame says about one entity
   * @param tick tick the frame is from
   */
  private read(tick: number): void {
    const { head } = this
    head.read(this.reader)

    const { id, operation } = head
    if (operation === SyncOperation.update) this.update(id, head.mask, tick)
    else if (operation === SyncOperation.enter) this.enter(id, tick)
    else {
      this.leave(
        id,
        tick,
        operation === SyncOperation.hide ? 'hidden' : 'removed',
      )
    }
  }

  /**
   * Reads an entity with every field
   * @param id the entity's number
   * @param tick tick the frame is from
   */
  private enter(id: number, tick: number): void {
    const kind = this.kinds.find(this.reader.varUint())
    if (kind === null) throw new DecoderError('Entity is unknown')

    const shadow = this.shadows.get(id)
    if (shadow !== undefined) {
      if (shadow.kind !== kind) {
        throw new DecoderError('Entity changed its class')
      }

      this.merge(shadow, tick)
      return
    }

    const values = kind.readAll(this.reader)
    if ((this.graves.get(id)?.tick ?? 0) > tick) return

    const entity = EntityStore.build(kind, values)
    entity.sync.id = id
    this.graves.delete(id)
    this.shadows.set(id, new EntityShadow(entity, kind, tick))
    this.entities.set(id, entity)
    this.news.push({ entity, fields: null, reason: null })
  }

  /**
   * Reads the fields that changed on an entity
   * @param id the entity's number
   * @param present bit for each field
   * @param tick tick the frame is from
   */
  private update(id: number, present: number, tick: number): void {
    const { reader } = this
    const shadow = this.shadows.get(id)
    if (shadow === undefined) {
      const kind = this.graves.get(id)?.kind ?? null
      if (kind === null) throw new DecoderError('Entity is unknown')

      kind.skip(kind.check(present), reader)
      return
    }

    const { kind, entity, ticks } = shadow
    const mask = kind.check(present)
    const fields = this.listeners.hearsChanges(kind.type)
      ? new Set<string>()
      : null

    for (let rest = mask; rest !== 0; rest &= rest - 1) {
      const index = 31 - Math.clz32(rest & -rest)
      const value = kind.readOne(index, reader)
      if (tick < (ticks[index] ?? 0)) continue

      ticks[index] = tick
      entity.sync.values[index] = value
      fields?.add(kind.names[index] ?? '')
    }

    if (fields !== null && fields.size > 0) {
      this.news.push({ entity, fields, reason: null })
    }
  }

  /**
   * Brings a known entity up to date from a full copy
   * @param shadow the entity
   * @param tick tick they're from
   */
  private merge(shadow: EntityShadow, tick: number): void {
    const { entity, kind, ticks } = shadow
    const fields = this.listeners.hearsChanges(kind.type)
      ? new Set<string>()
      : null

    for (let index = 0; index < ticks.length; index++) {
      const value = kind.readOne(index, this.reader)
      if (tick <= (ticks[index] ?? 0)) continue

      const slot = entity.sync.layout.slots[index]
      ticks[index] = tick
      if (slot?.equal(entity.sync.values[index], value) !== false) continue

      entity.sync.values[index] = value
      fields?.add(slot.name)
    }

    shadow.tick = Math.max(shadow.tick, tick)
    if (fields !== null && fields.size > 0) {
      this.news.push({ entity, fields, reason: null })
    }
  }

  /**
   * Takes an entity away
   * @param id the entity's number
   * @param tick tick the frame is from
   * @param reason why it went away
   */
  private leave(id: number, tick: number, reason: LeaveReason): void {
    const shadow = this.shadows.get(id)
    const known = shadow ?? this.graves.get(id)
    if (tick < (known?.tick ?? 0)) return

    this.graves.set(id, { kind: known?.kind ?? null, tick })
    if (shadow === undefined) return

    this.shadows.delete(id)
    this.entities.delete(id)
    this.news.push({ entity: shadow.entity, fields: null, reason })
  }

  /**
   * Forgets what no frame in flight can mention
   * @param floor oldest tick the server still waits for
   */
  private raise(floor: number): void {
    if (floor <= this.floor) return

    this.floor = floor
    for (const [id, grave] of this.graves) {
      if (grave.tick < floor) this.graves.delete(id)
    }
  }

  /**
   * Tells listeners what happened
   */
  private report(): void {
    if (this.news.length === 0) return

    const { news } = this
    this.news = []
    for (const item of news) this.listeners.tell(item)
  }

  /**
   * Builds a copy
   * @param kind its class
   * @param values values in wire order
   */
  private static build(
    kind: EntityKind,
    values: readonly unknown[],
  ): AnyEntity {
    try {
      return kind.build(values)
    } catch (cause) {
      throw new DecoderError('Entity is invalid', { cause })
    }
  }
}
