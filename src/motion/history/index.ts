import type { AnyEntity } from '../../sync/any/index.ts'
import type { EntityType } from '../../sync/entity/index.ts'
import type { SyncWorld } from '../../sync/world/service/index.ts'
import type { NumericField } from '../numeric/index.ts'
import { MotionTrack, type TrackOptions } from '../track/index.ts'

/**
 * What to remember
 */
export type HistoryOptions<K extends string> = {
  /**
   * Number fields to remember
   */
  readonly fields: readonly K[]

  /**
   * Size of a full turn for fields that are angles
   */
  readonly circles?: Partial<Readonly<Record<K, number>>>

  /**
   * Distance that counts as a teleport
   */
  readonly jump?: number

  /**
   * How far back it goes in ms, 500 by default
   */
  readonly keep?: number
}

/**
 * Remembers where entities were
 * @class
 */
export class WorldHistory<E extends AnyEntity, K extends string> {
  /**
   * Ticks between clearing out deleted entities
   */
  private static readonly sweepEvery: number = 64

  /**
   * World the entities are in
   */
  private readonly world: SyncWorld

  /**
   * Entity class
   */
  private readonly type: unknown

  /**
   * Number fields to remember
   */
  private readonly fields: readonly K[]

  /**
   * How to move between two samples
   */
  private readonly options: TrackOptions

  /**
   * How far back it goes in ms
   */
  private readonly keep: number

  /**
   * Where each entity was
   */
  private readonly tracks: Map<AnyEntity, MotionTrack>

  /**
   * One value per field, used over and over
   */
  private readonly sample: number[]

  /**
   * Stops listening
   */
  private readonly off: () => void

  /**
   * World time of the tick before
   */
  private before: number

  /**
   * Ticks so far
   */
  private ticks: number

  /**
   * @param world world the entities are in
   * @param type entity class
   * @param options what to remember
   */
  private constructor(
    world: SyncWorld,
    type: EntityType<E>,
    options: HistoryOptions<K>,
  ) {
    const { fields, circles } = options

    this.world = world
    this.type = type
    this.fields = fields
    this.options = {
      circles: fields.map((field: K): number => circles?.[field] ?? 0),
      jump: options.jump ?? Infinity,
    }
    this.keep = options.keep ?? 500
    this.tracks = new Map<AnyEntity, MotionTrack>()
    this.sample = fields.map((): number => 0)
    this.before = 0
    this.ticks = 0
    this.off = world.onTick((time: number): void => {
      this.record(time)
    })
  }

  /**
   * Remembers every entity of a class
   * @param world world the entities are in
   * @param type entity class
   * @param options what to remember
   */
  public static of<E extends AnyEntity, K extends NumericField<E>>(
    world: SyncWorld,
    type: EntityType<E>,
    options: HistoryOptions<K>,
  ): WorldHistory<E, K> {
    const { keep, fields, jump, circles } = options
    if (fields.length === 0) throw new Error('Nothing to remember')
    if (keep !== undefined && !(Number.isFinite(keep) && keep > 0)) {
      throw new Error('Keep is invalid')
    }

    if (jump !== undefined && !(jump > 0)) throw new Error('Jump is invalid')
    if (!MotionTrack.areCircles(circles ?? {})) {
      throw new Error('Circle is invalid')
    }

    return new WorldHistory<E, K>(world, type, options)
  }

  /**
   * Where an entity was, no further back than it remembers
   * @param entity the entity
   * @param time world time the client was drawing
   */
  public at(entity: E, time: number): Readonly<Record<K, number>> {
    const place: Record<string, number> = {}
    const track = this.tracks.get(entity)
    this.read(entity)
    track?.read(Math.max(time, this.world.time - this.keep), this.sample)
    for (const [index, field] of this.fields.entries()) {
      place[field] = this.sample[index] ?? 0
    }

    return place as Readonly<Record<K, number>>
  }

  /**
   * Stops remembering
   */
  public stop(): void {
    this.off()
    this.tracks.clear()
  }

  /**
   * Takes note of where everything is
   * @param time world time of the tick
   */
  private record(time: number): void {
    const { world, tracks, sample, before } = this
    for (const entity of world.all()) {
      if (entity.constructor !== this.type) continue

      let track = tracks.get(entity)
      if (track === undefined) {
        track = new MotionTrack(this.options)
        tracks.set(entity, track)
      }

      this.read(entity)
      track.add(time, before, sample, time - this.keep)
    }

    this.before = time
    this.ticks += 1
    if (this.ticks % WorldHistory.sweepEvery !== 0) return

    for (const entity of tracks.keys()) {
      if (!world.has(entity)) tracks.delete(entity)
    }
  }

  /**
   * Reads an entity's fields into the sample
   * @param entity the entity
   */
  private read(entity: AnyEntity): void {
    const values = entity as unknown as Readonly<Record<string, number>>
    for (let index = 0; index < this.fields.length; index++) {
      this.sample[index] = values[this.fields[index] ?? ''] ?? 0
    }
  }
}
