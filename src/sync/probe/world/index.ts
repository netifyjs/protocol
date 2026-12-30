import { TypeName } from '../../../describe/name/index.ts'
import type { Session } from '../../../session/client/index.ts'
import type { EntityKind } from '../../kind/index.ts'
import type { WorldEngine } from '../../world/engine/index.ts'
import type { WorldObserver } from '../../world/observer/index.ts'
import type { Sightline } from '../../world/sightline/index.ts'
import { FrameLedger } from '../ledger/index.ts'
import type {
  ProbedEntity,
  ProbedKind,
  ProbedPlayer,
  ProbedWorld,
  ProbedStats,
} from '../report/index.ts'
import { PlayerTally } from '../tally/index.ts'
import { TickTimes } from '../times/index.ts'
import { ValueText } from '../value/index.ts'

/**
 * Names a player, or null
 */
export type PlayerNamer = (session: Session) => string | null

/**
 * Measures what a world sends and to whom
 * @class
 */
export class WorldProbe implements WorldObserver {
  /**
   * Frames read a tick at most
   */
  private static readonly budget: number = 64

  /**
   * Entities on the map at most
   */
  private static readonly crowd: number = 5000

  /**
   * World being watched
   */
  private readonly world: WorldEngine

  /**
   * Names the players
   */
  private readonly namer: PlayerNamer

  /**
   * Costs over every player
   */
  private readonly ledger: FrameLedger

  /**
   * Costs for the picked player
   */
  private readonly close: FrameLedger

  /**
   * Counts by view
   */
  private readonly tallies: Map<Sightline, PlayerTally>

  /**
   * How long each tick took in ms
   */
  private readonly times: TickTimes

  /**
   * One in how many frames gets read
   */
  private stride: number

  /**
   * Frames sent this tick
   */
  private frames: number

  /**
   * Bytes sent since the last report
   */
  private bytes: number

  /**
   * Which frame of each stride gets read
   */
  private turn: number

  /**
   * Number of the next player
   */
  private next: number

  /**
   * Picked player, or null
   */
  private picked: PlayerTally | null

  /**
   * Moment of the last report
   */
  private since: number

  /**
   * @param world world to watch
   * @param namer names the players
   */
  public constructor(world: WorldEngine, namer: PlayerNamer) {
    this.world = world
    this.namer = namer
    this.ledger = new FrameLedger(world)
    this.close = new FrameLedger(world)
    this.tallies = new Map<Sightline, PlayerTally>()
    this.times = new TickTimes()
    this.stride = WorldProbe.strideOf(world.watching)
    this.frames = 0
    this.bytes = 0
    this.turn = 0
    this.next = 1
    this.picked = null
    this.since = performance.now()
    world.observers.add(this)
  }

  /**
   * Stops measuring
   */
  public end(): void {
    this.world.observers.delete(this)
  }

  /**
   * Entity classes in the world
   */
  public get kinds(): ProbedKind[] {
    return this.world.kinds.all.map((kind: EntityKind): ProbedKind => ({
      number: kind.number,
      name: TypeName.of(kind.type),
      fields: kind.names,
    }))
  }

  /**
   * Whether entities have positions
   */
  public get isMapped(): boolean {
    return this.world.grid !== null
  }

  /**
   * Takes note of a tick
   * @param duration how long it took in ms
   */
  public ticked(duration: number): void {
    this.times.add(duration)
    this.stride = WorldProbe.strideOf(this.frames)
    this.turn += 1
    this.frames = 0
  }

  /**
   * Counts a frame
   * @param sightline whose it is
   * @param body the packed changes
   */
  public sent(sightline: Sightline, body: Uint8Array): void {
    const tally = this.tallyOf(sightline)
    tally.add(body.length)
    this.bytes += body.length
    if (tally === this.picked) this.close.add(body)

    if ((this.frames + this.turn) % this.stride === 0) this.ledger.add(body)
    this.frames += 1
  }

  /**
   * Picks a player to look at closely
   * @param key their number, or null
   */
  public pick(key: number | null): void {
    if (key === (this.picked?.key ?? null)) return

    this.close.clear()
    this.picked =
      [...this.tallies.values()].find(
        (tally: PlayerTally): boolean => tally.key === key,
      ) ?? null
  }

  /**
   * Number of a player, or null
   * @param session the player
   */
  public keyOf(session: Session): number | null {
    const sightline = this.world.viewers.get(session)
    return sightline === undefined ? null : this.tallyOf(sightline).key
  }

  /**
   * Session of the picked player, or null
   */
  public get session(): Session | null {
    return this.picked?.sightline.session ?? null
  }

  /**
   * Numbers since the last time
   */
  public stats(): ProbedStats {
    const now = performance.now()
    const scale = 1000 / Math.max(1, now - this.since)
    const { ticks, count } = this.times.take()
    const { bytes, ledger } = this
    const ratio = ledger.counted === 0 ? 1 : bytes / ledger.counted
    this.bytes = 0
    this.since = now
    this.tidy()

    return {
      ticks,
      rate: count * scale,
      players: [...this.tallies.values()].map(
        (tally: PlayerTally): ProbedPlayer => tally.take(scale),
      ),
      sampled: Math.round(ratio),
      costs: ledger.take(scale * ratio),
      focus: this.picked === null ? null : this.close.take(scale),
    }
  }

  /**
   * The world right now
   * @param entity id of the picked entity, or null
   */
  public live(entity: number | null): ProbedWorld {
    const picked = this.picked?.sightline ?? null
    const sightline = picked?.isActive === true ? picked : null
    const spot = sightline?.spot ?? null
    const visible: number[] = []
    for (const entry of sightline?.entries() ?? []) visible.push(entry.id)

    return {
      size: this.world.size,
      places: this.places(),
      visible,
      view:
        sightline === null || spot === null
          ? null
          : { x: spot.x, y: spot.y, range: sightline.range },
      entity: entity === null ? null : this.look(entity),
    }
  }

  /**
   * Where everything stands
   */
  private places(): number[] {
    const { world } = this
    const places: number[] = []
    if (world.grid === null) return places

    const step = Math.ceil(world.size / WorldProbe.crowd)
    let index = 0
    for (const entry of world.entries.values()) {
      if (index++ % step !== 0) continue

      const point = world.locate(entry.entity)
      if (point === null) continue

      places.push(
        entry.id,
        entry.kind.number,
        Math.round(point.x * 10) / 10,
        Math.round(point.y * 10) / 10,
      )
    }

    return places
  }

  /**
   * One entity up close, or null
   * @param id its id
   */
  private look(id: number): ProbedEntity | null {
    const entry = this.world.entries.get(id)
    if (entry === undefined) return null

    let seen = 0
    for (const sightline of this.world.viewers.values()) {
      if (sightline.sees(entry)) seen += 1
    }

    return {
      id,
      kind: entry.kind.number,
      values: entry.record.values.map((value: unknown): string =>
        ValueText.of(value),
      ),
      seen,
    }
  }

  /**
   * One in how many frames to read
   * @param frames how many there are a tick
   */
  private static strideOf(frames: number): number {
    return Math.max(1, Math.ceil(frames / WorldProbe.budget))
  }

  /**
   * Adds new players and drops the ones who left
   */
  private tidy(): void {
    for (const sightline of this.world.viewers.values()) {
      this.tallyOf(sightline)
    }

    for (const sightline of this.tallies.keys()) {
      if (this.world.viewers.get(sightline.session) === sightline) continue

      this.tallies.delete(sightline)
      if (this.picked?.sightline === sightline) this.picked = null
    }
  }

  /**
   * Counts for a player
   * @param sightline their view
   */
  private tallyOf(sightline: Sightline): PlayerTally {
    const known = this.tallies.get(sightline)
    if (known !== undefined) return known

    const key = this.next++
    const name = this.namer(sightline.session) ?? `player ${String(key)}`
    const tally = new PlayerTally(key, sightline, name)
    this.tallies.set(sightline, tally)
    return tally
  }
}
