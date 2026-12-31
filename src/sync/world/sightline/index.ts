import { SendQueueFullError } from '@netifyjs/netify'

import { type Seen, State } from '../../../control/index.ts'
import type { Protocol } from '../../../protocol/index.ts'
import type { Session } from '../../../session/client/index.ts'
import type { AnyEntity } from '../../any/index.ts'
import { SyncOperation } from '../../operation/index.ts'
import { FrameStamp } from '../../stamp/index.ts'
import type { WorldEntry } from '../entry/index.ts'
import { SyncFrame } from '../frame/index.ts'
import {
  type SyncCargo,
  type SyncFlight,
  SyncFlights,
  type SyncLeave,
} from '../flights/index.ts'
import type { WatchOptions } from '../options/index.ts'
import type { SyncPoint } from '../point/index.ts'
import { SyncRoute } from '../route/index.ts'
import type { WorldEngine } from '../engine/index.ts'
import { Sight } from '../sight/index.ts'

/**
 * Works out what one player sees and sends it
 * @class
 */
export class Sightline {
  /**
   * Default bytes a tick
   */
  private static readonly defaultMaxBytes: number = 32 * 1024

  /**
   * Arrivals that are quicker to place one by one
   */
  private static readonly few: number = 8

  /**
   * Fewest entities in view per change before looking them up
   */
  private static readonly sparse: number = 4

  /**
   * Whose view it is
   */
  public readonly session: Session

  /**
   * How far they see
   */
  public readonly range: number

  /**
   * World they look at
   */
  private readonly world: WorldEngine

  /**
   * What they get to see
   */
  private readonly options: WatchOptions

  /**
   * How far something goes before it disappears
   */
  private readonly reach: number

  /**
   * Most bytes a tick
   */
  private readonly maxBytes: number

  /**
   * Number of this view on the connection
   */
  private readonly epoch: number

  /**
   * How frames get to them
   */
  private readonly route: SyncRoute

  /**
   * Entities in view
   */
  private readonly sights: Map<WorldEntry, Sight>

  /**
   * Entities that came into view this tick
   */
  private readonly fresh: Sight[]

  /**
   * Entities in view by id
   */
  private readonly list: Sight[]

  /**
   * Entities the client has to forget
   */
  private readonly leaves: Map<number, SyncLeave>

  /**
   * Frames the client hasn't confirmed
   */
  private readonly flights: SyncFlights

  /**
   * Entity they steer, or null while it's out of view
   */
  private self: Sight | null

  /**
   * Newest input the client knows is in
   */
  private settled: number

  /**
   * Input the next frame confirms, or 0
   */
  private turn: number

  /**
   * Entities in view before that still are
   */
  private met: number

  /**
   * Whether everything in the world was looked at once
   */
  private started: boolean

  /**
   * Stamp the client can measure the next one from, or null
   */
  private base: FrameStamp | null

  /**
   * Where in the list the next tick starts
   */
  private cursor: number

  /**
   * Tick everything in view went out up to, or -1
   */
  private complete: number

  /**
   * Entities in the frame being packed
   */
  private packed: Sight[]

  /**
   * Tick each of those was at before
   */
  private before: number[]

  /**
   * Entities the frame says to forget
   */
  private gone: SyncLeave[]

  /**
   * Entities in view that changed this tick
   */
  private readonly found: Sight[]

  /**
   * @param world world they look at
   * @param session whose view it is
   * @param protocol protocol that packs the frames
   * @param options what they get to see
   */
  public constructor(
    world: WorldEngine,
    session: Session,
    protocol: Protocol,
    options: WatchOptions,
  ) {
    const reason = Sightline.refusal(options)
    if (reason !== null) throw new Error(reason)

    const range = options.range ?? 0

    this.session = session
    this.world = world
    this.options = options
    this.range = range
    this.reach = range + (options.margin ?? range / 10)
    this.maxBytes = options.maxBytes ?? Sightline.defaultMaxBytes
    this.route = new SyncRoute(session, protocol)
    this.epoch = session.internals.view(this)
    this.sights = new Map<WorldEntry, Sight>()
    this.fresh = []
    this.list = []
    this.leaves = new Map<number, SyncLeave>()
    this.flights = new SyncFlights(
      (flight: SyncFlight): void => {
        this.land(flight)
      },
      (flight: SyncFlight): void => {
        this.lose(flight)
      },
    )
    this.self = null
    this.settled = 0
    this.turn = 0
    this.met = 0
    this.started = false
    this.base = null
    this.cursor = 0
    this.complete = -1
    this.packed = []
    this.before = []
    this.gone = []
    this.found = []
  }

  /**
   * How many entities they can see
   */
  public get size(): number {
    return this.list.length
  }

  /**
   * Whether they can see an entity
   * @param entity the entity
   */
  public has(entity: AnyEntity): boolean {
    const entry = this.world.entries.get(entity.id)
    return entry?.entity === entity && this.sights.has(entry)
  }

  /**
   * Entity they stay close to, or null
   */
  public get centre(): AnyEntity | null {
    const { near } = this.options
    return near !== undefined && 'sync' in near ? near : null
  }

  /**
   * Where they look from, or null
   */
  public get spot(): SyncPoint | null {
    const { near } = this.options
    if (near === undefined) return null

    return 'sync' in near ? this.world.locate(near) : near
  }

  /**
   * Everything in view
   */
  public *entries(): IterableIterator<WorldEntry> {
    for (const sight of this.list) yield sight.entry
  }

  /**
   * Whether an entry is in view
   * @param entry the entry
   */
  public sees(entry: WorldEntry): boolean {
    return this.sights.has(entry)
  }

  /**
   * Whether the session still looks at this world
   */
  public get isActive(): boolean {
    return this.session.active && this.session.internals.viewer === this
  }

  /**
   * Settles the frames the client has
   * @param seen what it has
   */
  public confirm(seen: Seen): void {
    if (seen.epoch === this.epoch) {
      this.flights.confirm(seen.newest, seen.before)
    }
  }

  /**
   * Works out what's in view
   * @param tick the current tick
   */
  public look(tick: number): void {
    try {
      this.survey(tick)
    } catch (error) {
      this.started = false
      throw error
    } finally {
      if (this.fresh.length > 0) this.arrange()
    }
  }

  /**
   * Goes over what could be in view
   * @param tick the current tick
   */
  private survey(tick: number): void {
    const { near, sees } = this.options
    if (near === undefined && sees === undefined) {
      this.follow(tick)
      return
    }

    const look = this.recall()
    if (near === undefined) {
      for (const entry of this.world.entries.values()) {
        this.meet(entry, tick, look)
      }
    } else {
      this.scan(near, tick, look)
    }

    if (this.met < this.list.length) this.prune(tick)
  }

  /**
   * Sends what changed
   * @param tick the current tick
   * @param now current time in ms
   */
  public send(tick: number, now: number): void {
    const { route } = this
    if (!route.isReady) return
    if (route.isLoose) this.flights.expire(now - route.patience)

    try {
      this.pack(tick, now)
    } catch (error) {
      this.rewind(tick)
      if (!(error instanceof SendQueueFullError)) throw error
    }
  }

  /**
   * Leaves a world the player no longer looks at
   */
  public part(): void {
    const { viewers } = this.world
    if (viewers.get(this.session) === this) viewers.delete(this.session)
  }

  /**
   * Tells the client to forget everything
   */
  public end(): void {
    const { session } = this
    if (session.internals.viewer !== this) return

    session.internals.view(null)
    if (!session.active) return

    const frame = new SyncFrame()
    frame.open()

    const body = frame.seal(FrameStamp.end(this.epoch + 1), null).slice()
    this.route.send(State.of({ body }), false)
  }

  /**
   * Keeps up with a world where everything is in view
   * @param tick the current tick
   */
  private follow(tick: number): void {
    const { world, started } = this
    const arrived = started ? world.arrived : world.entries.values()
    const departed = started ? world.departed : this.entries()
    this.started = true

    for (const entry of departed) {
      const sight = this.sights.get(entry)
      if (entry.gone && sight !== undefined) sight.stamp = -1
    }

    if (!started || world.departed.length > 0) this.prune(0)

    const look = this.world.nextLook()
    for (const entry of arrived) {
      if (!this.sights.has(entry)) this.meet(entry, tick, look)
    }
  }

  /**
   * Takes out everything last in view before a tick
   * @param tick the tick
   */
  private prune(tick: number): void {
    const { list } = this
    let kept = 0
    for (const sight of list) {
      if (sight.stamp < tick) {
        this.leave(sight)
        continue
      }

      list[kept] = sight
      kept += 1
    }

    list.length = kept
  }

  /**
   * Puts what came into view in its place on the list
   */
  private arrange(): void {
    const { fresh, list } = this
    this.complete = -1

    const few = fresh.length <= Sightline.few
    for (const sight of fresh) {
      let place = list.length
      list.push(sight)
      if (!few) continue

      for (; place > 0; place--) {
        const before = list[place - 1]
        if (before === undefined || before.entry.id < sight.entry.id) break

        list[place] = before
      }

      list[place] = sight
    }

    if (!few) {
      list.sort(
        (left: Sight, right: Sight): number => left.entry.id - right.entry.id,
      )
    }

    fresh.length = 0
  }

  /**
   * Marks what's in view already
   */
  private recall(): number {
    const { list } = this
    const look = this.world.nextLook()
    this.met = 0
    for (let index = 0; index < list.length; index++) {
      const entry = list[index]?.entry
      if (entry === undefined) continue

      entry.look = look
      entry.place = index
    }

    return look
  }

  /**
   * Looks around a point
   * @param near what they stay close to
   * @param tick the current tick
   * @param look number of this look
   */
  private scan(near: AnyEntity | SyncPoint, tick: number, look: number): void {
    const { grid } = this.world
    const point = 'sync' in near ? this.world.locate(near) : near
    if (grid === null || point === null) return

    grid.scan(point, this.range, this.reach)
    for (const entry of grid.near) this.meet(entry, tick, look)

    for (const entry of grid.fringe) {
      if (entry.look === look) this.meet(entry, tick, look)
    }
  }

  /**
   * Takes note of an entity in view
   * @param entry the entity
   * @param tick the current tick
   * @param look number of this look
   */
  private meet(entry: WorldEntry, tick: number, look: number): void {
    const { sees } = this.options
    if (entry.gone || sees?.(entry.entity) === false) return

    if (entry.look === look) {
      const known = this.list[entry.place]
      if (known === undefined) return

      known.stamp = tick
      this.met += 1
      return
    }

    const told = this.leaves.delete(entry.id)
    const sight = new Sight(entry, told, tick)
    this.sights.set(entry, sight)
    this.fresh.push(sight)
    if (entry.entity === this.options.own) this.self = sight
  }

  /**
   * Takes an entity out of view
   * @param sight the entity
   */
  private leave(sight: Sight): void {
    const { entry } = sight
    this.sights.delete(entry)
    if (sight === this.self) this.self = null

    if (!sight.told) return

    this.leaves.set(entry.id, {
      id: entry.id,
      operation: entry.gone ? SyncOperation.remove : SyncOperation.hide,
      sent: false,
    })
  }

  /**
   * Fills frames and sends them
   * @param tick the current tick
   * @param now current time in ms
   */
  private pack(tick: number, now: number): void {
    const { world, list, route, maxBytes } = this
    const { frame, arena } = world
    const { limit, isLoose: loose } = route
    const { turn } = this.session.internals
    let total = 0
    frame.open()
    this.turn = turn > this.settled ? turn : 0
    if (this.self !== null) this.lead(this.self, tick)

    for (const leave of this.leaves.values()) {
      if (leave.sent) continue
      if (frame.filled + SyncFrame.overhead > limit) {
        total += frame.filled
        this.flush(frame, tick, now)
      }

      frame.leave(leave.id, leave.operation)
      this.gone.push(leave)
      leave.sent = true
    }

    const isSparse =
      this.complete === tick - 1 &&
      world.dirty.length * Sightline.sparse < list.length
    const sights = isSparse ? this.pick(world.dirty) : list
    const count = sights.length
    if (this.cursor >= count) this.cursor = 0
    const first = isSparse ? 0 : this.cursor
    this.complete = tick

    let room = Math.min(limit, maxBytes - total)
    for (let step = 0; step < count; step++) {
      const place = first + step
      const index = place < count ? place : place - count
      const sight = sights[index]
      if (
        sight === undefined ||
        sight.coming ||
        sight.entry.record.latest <= sight.sent
      ) {
        continue
      }

      const { entry } = sight
      const whole = sight.known < 0
      const size =
        SyncFrame.overhead +
        (whole
          ? world.packWhole(entry, tick)
          : world.packSince(entry, sight.sent, tick))
      if (frame.filled + size > room) {
        if (frame.filled > 0 && frame.filled + size > limit) {
          total += frame.filled
          this.flush(frame, tick, now)
        }

        const used = total + frame.filled
        if (used > 0 && used + size > maxBytes) {
          this.cursor = isSparse ? list.indexOf(sight) : index
          this.complete = -1
          break
        }

        room = Math.min(limit, maxBytes - total)
      }

      if (whole) frame.enter(entry.id, arena, entry.wholeAt, entry.wholeSize)
      else {
        frame.update(
          entry.id,
          entry.partMask,
          arena,
          entry.partAt,
          entry.partSize,
        )
      }

      if (loose) {
        this.packed.push(sight)
        this.before.push(sight.sent)
      } else if (whole) sight.known = tick

      sight.sent = tick
      sight.told = true
    }

    const isNews = this.base === null && this.epoch > 1
    if (frame.filled > 0 || this.turn > 0 || isNews) {
      this.flush(frame, tick, now)
    }
  }

  /**
   * Finds the ones in view
   * @param entries entities to look for
   */
  private pick(entries: readonly WorldEntry[]): readonly Sight[] {
    const { found, list } = this
    found.length = 0
    for (const entry of entries) {
      const guess = list[entry.place]
      if (guess?.entry === entry) {
        found.push(guess)
        continue
      }

      const sight = this.sights.get(entry)
      if (sight === undefined) continue

      entry.place = this.placeOf(entry.id)
      found.push(sight)
    }

    return found
  }

  /**
   * Finds where an entity is on the list
   * @param id its number
   */
  private placeOf(id: number): number {
    const { list } = this
    let low = 0
    let high = list.length - 1
    while (low < high) {
      const middle = (low + high) >> 1
      if ((list[middle]?.entry.id ?? 0) < id) low = middle + 1
      else high = middle
    }

    return low
  }

  /**
   * Packs the entity they steer ahead of the rest
   * @param sight the entity
   * @param tick the current tick
   */
  private lead(sight: Sight, tick: number): void {
    const { world, route } = this
    const { entry } = sight
    const loose = route.isLoose
    const since = loose ? sight.known : sight.sent
    if (sight.coming || entry.record.latest <= since) return

    const whole = loose || sight.known < 0
    const size = whole
      ? world.packWhole(entry, tick)
      : world.packSince(entry, since, tick)
    if (size + SyncFrame.overhead > route.limit) return

    const { frame, arena } = world
    if (whole) frame.enter(entry.id, arena, entry.wholeAt, entry.wholeSize)
    else {
      frame.update(
        entry.id,
        entry.partMask,
        arena,
        entry.partAt,
        entry.partSize,
      )
    }

    if (loose) {
      this.packed.push(sight)
      this.before.push(-1)
    } else if (whole) sight.known = tick

    sight.sent = tick
    sight.told = true
  }

  /**
   * Sends the frame being packed and starts another
   * @param frame the packed changes
   * @param tick the current tick
   * @param now current time in ms
   */
  private flush(frame: SyncFrame, tick: number, now: number): void {
    const { route, flights } = this
    const loose = route.isLoose
    const whole = frame.filled <= route.limit
    const reliable = !loose || !whole
    const stamp = FrameStamp.of({
      epoch: this.epoch,
      tick,
      time: this.world.time,
      turn: Math.max(this.turn, this.base?.turn ?? 0),
      frame: loose ? this.session.internals.nextFrame() : 0,
      behind: tick - (flights.oldest ?? tick),
    })

    this.turn = 0

    const isShown = this.world.observers.size > 0
    const { filled } = frame
    const sealed = frame.seal(stamp, loose && reliable ? null : this.base)
    const body = isShown || !route.isDirect ? sealed.slice() : sealed
    try {
      route.send(State.of({ body }), whole)
    } catch (error) {
      this.base = null
      throw error
    }

    frame.open()
    if (loose) flights.add(this.load(stamp, now, reliable))
    else this.pass(stamp)

    if (isShown) this.show(body.subarray(body.length - filled))
  }

  /**
   * Takes note of what a frame carries
   * @param stamp when its values are from
   * @param now current time in ms
   * @param reliable whether the transport resends it
   */
  private load(stamp: FrameStamp, now: number, reliable: boolean): SyncFlight {
    const flight: SyncFlight = {
      stamp,
      at: now,
      reliable,
      sights: this.packed,
      before: this.before,
      leaves: this.gone,
    }

    this.packed = []
    this.before = []
    this.gone = []
    if (!reliable) return flight

    for (const sight of flight.sights) sight.coming = sight.known < 0
    return flight
  }

  /**
   * Settles a frame that can't get lost
   * @param stamp when its values are from
   */
  private pass(stamp: FrameStamp): void {
    this.base = stamp
    this.settle(stamp, this.gone)
    this.gone.length = 0
  }

  /**
   * Forgets what the client knows about by now
   * @param stamp stamp of the frame that told it
   * @param leaves entities it told the client to forget
   */
  private settle(stamp: FrameStamp, leaves: readonly SyncLeave[]): void {
    this.settled = Math.max(this.settled, stamp.turn)
    for (const leave of leaves) {
      if (this.leaves.get(leave.id) === leave) this.leaves.delete(leave.id)
    }
  }

  /**
   * Shows a frame to whoever watches the world
   * @param body the packed changes
   */
  private show(body: Uint8Array): void {
    const start = performance.now()
    for (const observer of this.world.observers) {
      try {
        observer.sent(this, body)
      } catch (error) {
        this.world.fail(error)
      }
    }

    this.world.watched += performance.now() - start
  }

  /**
   * Takes note of a frame the client has
   * @param flight the frame
   */
  private land(flight: SyncFlight): void {
    const { sights, before, stamp } = flight
    if (stamp.frame === 0 || stamp.frame > (this.base?.frame ?? 0)) {
      this.base = stamp
    }

    for (let index = 0; index < sights.length; index++) {
      const sight = sights[index]
      if (sight === undefined) continue

      if (sight.coming) this.complete = -1
      if (flight.reliable) sight.coming = false
      if (sight.known < 0) sight.known = stamp.tick
      else if (before[index] === -1) {
        sight.known = Math.max(sight.known, stamp.tick)
      }
    }

    this.settle(stamp, flight.leaves)
  }

  /**
   * Winds back to what the client had before a lost frame
   * @param flight the frame
   */
  private lose(flight: SyncCargo): void {
    this.complete = -1
    for (const [index, sight] of flight.sights.entries()) {
      const before = Math.max(flight.before[index] ?? -1, sight.known)
      sight.sent = Math.min(sight.sent, before)
      if (flight.reliable) sight.coming = false
    }

    for (const leave of flight.leaves) leave.sent = false
  }

  /**
   * Winds back a frame that never got finished
   * @param tick the current tick
   */
  private rewind(tick: number): void {
    this.lose({
      reliable: false,
      sights: this.packed,
      before: this.before,
      leaves: this.gone,
    })
    this.packed = []
    this.before = []
    this.gone = []
    if (!this.route.isLoose) this.unwind(tick)
  }

  /**
   * Winds back a tick that never went out
   * @param tick the tick
   */
  private unwind(tick: number): void {
    for (const sight of this.list) {
      if (sight.sent !== tick) continue
      if (sight.known === tick) sight.known = -1

      sight.sent = sight.known
    }
  }

  /**
   * What's wrong with the options, or null
   * @param options what they get to see
   */
  private static refusal(options: WatchOptions): string | null {
    const { near, range, margin, maxBytes } = options
    if ((near === undefined) !== (range === undefined)) {
      return 'Near and range go together'
    }

    if (near !== undefined && !('sync' in near)) {
      const { x, y } = near
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return 'Position is invalid'
      }
    }

    if (range !== undefined && !(Number.isFinite(range) && range > 0)) {
      return 'Range is invalid'
    }

    if (margin !== undefined && !(Number.isFinite(margin) && margin >= 0)) {
      return 'Margin is invalid'
    }

    if (
      maxBytes !== undefined &&
      !(Number.isInteger(maxBytes) && maxBytes > 0)
    ) {
      return 'Byte limit is invalid'
    }

    return null
  }
}
