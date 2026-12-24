import type { ClientEntities } from '../../client/entities/view/index.ts'
import type { AnyEntity } from '../../sync/any/index.ts'
import type { EntityType } from '../../sync/entity/index.ts'
import { PlaybackClock } from '../clock/index.ts'
import type { NumericField } from '../numeric/index.ts'
import { MotionTrack, type TrackOptions } from '../track/index.ts'

/**
 * What to smooth and how
 */
export type SmootherOptions<K extends string> = {
  /**
   * Number fields to smooth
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
   * Fixed delay in ms, worked out from the connection by default
   */
  readonly delay?: number
}

/**
 * One entity on its way
 */
type SmoothedEntity = {
  /**
   * Where it was over time
   */
  readonly track: MotionTrack

  /**
   * Values to draw
   */
  readonly shown: Record<string, number>
}

/**
 * Moves entities evenly between ticks
 * @class
 */
export class EntitySmoother<E extends AnyEntity, K extends string> {
  /**
   * Entities the player can see
   */
  private readonly entities: ClientEntities

  /**
   * Number fields to smooth
   */
  private readonly fields: readonly K[]

  /**
   * How to move between two samples
   */
  private readonly options: TrackOptions

  /**
   * World time to draw
   */
  private readonly clock: PlaybackClock

  /**
   * Entities on their way
   */
  private readonly moving: Map<AnyEntity, SmoothedEntity>

  /**
   * View the clock runs on
   */
  private view: number

  /**
   * One value per field, used over and over
   */
  private readonly sample: number[]

  /**
   * Stops listening
   */
  private readonly offs: readonly (() => void)[]

  /**
   * @param entities entities the player can see
   * @param type entity class
   * @param options what to smooth and how
   */
  private constructor(
    entities: ClientEntities,
    type: EntityType<E>,
    options: SmootherOptions<K>,
  ) {
    const { fields, circles } = options

    this.entities = entities
    this.fields = fields
    this.options = {
      circles: fields.map((field: K): number => circles?.[field] ?? 0),
      jump: options.jump ?? Infinity,
    }
    this.clock = new PlaybackClock(options.delay ?? null)
    this.moving = new Map<AnyEntity, SmoothedEntity>()
    this.view = entities.view
    this.sample = fields.map((): number => 0)
    this.offs = [
      entities.onEnter<E>(type, (entity: E): void => {
        this.enter(entity)
      }),
      entities.onLeave<E>(type, (entity: E): void => {
        this.moving.delete(entity)
      }),
      entities.onTick((tick: number): void => {
        this.record(tick)
      }),
    ]

    for (const entity of entities.all<E>(type)) this.enter(entity)
  }

  /**
   * Smooths every entity of a class
   * @param entities entities the player can see
   * @param type entity class
   * @param options what to smooth and how
   */
  public static of<E extends AnyEntity, K extends NumericField<E>>(
    entities: ClientEntities,
    type: EntityType<E>,
    options: SmootherOptions<K>,
  ): EntitySmoother<E, K> {
    const reason = EntitySmoother.refusal(options)
    if (reason !== null) throw new Error(reason)

    return new EntitySmoother<E, K>(entities, type, options)
  }

  /**
   * World time being drawn in ms
   */
  public get time(): number {
    return Math.max(0, Math.round(this.clock.time))
  }

  /**
   * How far behind the server it draws in ms
   */
  public get delay(): number {
    return this.clock.behind
  }

  /**
   * Moves everything on, once per picture
   * @param now local time in ms
   */
  public update(now: number = performance.now()): void {
    const time = this.clock.step(now)
    const { fields, sample } = this
    for (const { track, shown } of this.moving.values()) {
      track.read(time, sample)
      for (let index = 0; index < fields.length; index++) {
        shown[fields[index] ?? ''] = sample[index] ?? 0
      }
    }
  }

  /**
   * Where to draw an entity
   * @param entity the entity
   */
  public of(entity: E): Readonly<Record<K, number>> {
    const shown = this.moving.get(entity)?.shown
    return (shown ?? entity) as Readonly<Record<K, number>>
  }

  /**
   * Lets go of the entities
   */
  public stop(): void {
    for (const off of this.offs) off()
    this.moving.clear()
  }

  /**
   * Starts on an entity
   * @param entity the entity
   */
  private enter(entity: AnyEntity): void {
    const track = new MotionTrack(this.options)
    const { time } = this.entities
    this.read(entity)
    track.add(time, time, this.sample, 0)

    const shown: Record<string, number> = {}
    for (const [index, field] of this.fields.entries()) {
      shown[field] = this.sample[index] ?? 0
    }

    this.moving.set(entity, { track, shown })
  }

  /**
   * Takes note of where everything is
   * @param tick tick that came in
   */
  private record(tick: number): void {
    const { entities, clock, sample } = this
    if (tick < entities.tick) return
    if (entities.view !== this.view) clock.reset()

    this.view = entities.view

    clock.arrive(tick, entities.time, performance.now())
    for (const [entity, { track }] of this.moving) {
      this.read(entity)
      track.add(entities.time, clock.before, sample, clock.oldest)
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

  /**
   * What's wrong with the options, or null
   * @param options what to smooth and how
   */
  private static refusal(options: SmootherOptions<string>): string | null {
    const { fields, jump, delay } = options
    if (fields.length === 0) return 'Nothing to smooth'
    if (jump !== undefined && !(jump > 0)) return 'Jump is invalid'
    if (delay !== undefined && !(Number.isFinite(delay) && delay >= 0)) {
      return 'Delay is invalid'
    }

    return MotionTrack.areCircles(options.circles ?? {})
      ? null
      : 'Circle is invalid'
  }
}
