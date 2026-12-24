import type { ClientEntities } from '../../client/entities/view/index.ts'
import type { AnyEntity } from '../../sync/any/index.ts'
import type { EntityType } from '../../sync/entity/index.ts'
import type { NumericField } from '../numeric/index.ts'

/**
 * Packet that steers an entity
 */
export type TurnPacket = {
  /**
   * Its number, one higher each time
   */
  readonly turn: number
}

/**
 * Client that sends the inputs
 */
export type PredictorClient = {
  /**
   * Entities the player can see
   */
  readonly entities: ClientEntities

  /**
   * Sends a packet
   * @param packet the packet
   */
  send(packet: object): void
}

/**
 * What to predict and how
 */
export type PredictorOptions<
  E extends AnyEntity,
  I extends TurnPacket,
  K extends string,
> = {
  /**
   * The player's own entity
   */
  readonly entity: E

  /**
   * What an input does, the same as on the server
   */
  readonly step: (entity: E, input: I) => void

  /**
   * Number fields to ease back after a wrong guess
   */
  readonly fields: readonly K[]

  /**
   * How long that takes in ms, 100 by default
   */
  readonly ease?: number

  /**
   * Distance that's too far to ease
   */
  readonly jump?: number
}

/**
 * Moves the player's own entity before the server answers
 * @class
 */
export class EntityPredictor<
  E extends AnyEntity,
  I extends TurnPacket,
  K extends string,
> {
  /**
   * Inputs that may wait for the server
   */
  private static readonly maxPending: number = 8192

  /**
   * Client that sends the inputs
   */
  private readonly client: PredictorClient

  /**
   * What an input does
   */
  private readonly step: (entity: E, input: I) => void

  /**
   * Number fields to ease back
   */
  private readonly fields: readonly K[]

  /**
   * How long that takes in ms
   */
  private readonly ease: number

  /**
   * Distance that's too far to ease
   */
  private readonly jump: number

  /**
   * How far off each field still is
   */
  private readonly errors: number[]

  /**
   * Values to draw
   */
  private readonly shown: Record<string, number>

  /**
   * Stops listening
   */
  private readonly off: () => void

  /**
   * The server's copy
   */
  private source: E

  /**
   * The copy that's ahead
   */
  private guess: E

  /**
   * Values the server last sent
   */
  private known: readonly unknown[]

  /**
   * Inputs the server hasn't applied
   */
  private pending: I[]

  /**
   * Newest input the server has applied
   */
  private applied: number

  /**
   * Number of the newest input
   */
  private last: number

  /**
   * When the errors were last eased, by the caller's clock
   */
  private eased: number | null

  /**
   * The same moment by the local clock
   */
  private checked: number

  /**
   * @param client client that sends the inputs
   * @param options what to predict and how
   */
  private constructor(
    client: PredictorClient,
    options: PredictorOptions<E, I, K>,
  ) {
    const { entity, fields } = options

    this.client = client
    this.step = options.step
    this.fields = fields
    this.ease = options.ease ?? 100
    this.jump = options.jump ?? Infinity
    this.errors = fields.map((): number => 0)
    this.shown = {}
    this.source = entity
    this.guess = EntityPredictor.copy<E>(entity)
    this.known = [...entity.sync.values]
    this.pending = []
    this.applied = client.entities.turn
    this.last = client.entities.turn
    this.eased = null
    this.checked = performance.now()
    this.off = client.entities.onTick((): void => {
      this.settle()
    })
  }

  /**
   * Predicts an entity
   * @param client client that sends the inputs
   * @param options what to predict and how
   */
  public static of<
    E extends AnyEntity,
    I extends TurnPacket,
    K extends NumericField<E>,
  >(
    client: PredictorClient,
    options: PredictorOptions<E, I, K>,
  ): EntityPredictor<E, I, K> {
    const reason = EntityPredictor.refusal(options)
    if (reason !== null) throw new Error(reason)

    return new EntityPredictor<E, I, K>(client, options)
  }

  /**
   * The player's entity with every input applied
   */
  public get entity(): E {
    return this.guess
  }

  /**
   * Number for the next input
   */
  public get next(): number {
    return this.last + 1
  }

  /**
   * Inputs the server hasn't applied
   */
  public get waiting(): number {
    return this.pending.length
  }

  /**
   * Sends an input and applies it here straight away
   * @param input the input
   */
  public send(input: I): void {
    if (input.turn !== this.next) throw new Error('Turn is out of order')
    if (this.pending.length >= EntityPredictor.maxPending) {
      throw new Error('Too many inputs are waiting')
    }

    this.client.send(input)
    this.last = input.turn
    this.pending.push(input)
    this.step(this.guess, input)
  }

  /**
   * Where to draw the player
   * @param now local time in ms
   */
  public draw(now: number = performance.now()): Readonly<Record<K, number>> {
    const local = performance.now()
    this.fade(this.eased === null ? local - this.checked : now - this.eased)
    this.eased = now
    this.checked = local
    for (let index = 0; index < this.fields.length; index++) {
      const field = this.fields[index] ?? ''
      this.shown[field] =
        EntityPredictor.read(this.guess, field) + (this.errors[index] ?? 0)
    }

    return this.shown as Readonly<Record<K, number>>
  }

  /**
   * Switches to another entity, like after a respawn
   * @param entity the player's new entity
   */
  public follow(entity: E): void {
    this.source = entity
    this.guess = EntityPredictor.copy<E>(entity)
    this.known = [...entity.sync.values]
    this.pending = []
    this.errors.fill(0)
  }

  /**
   * Lets go of the entity
   */
  public stop(): void {
    this.off()
  }

  /**
   * Starts again from what the server says
   */
  private settle(): void {
    const { turn } = this.client.entities
    const { values } = this.source.sync
    const moved = values.some(
      (value: unknown, index: number): boolean => value !== this.known[index],
    )
    if (turn === this.applied && !moved) return

    const local = performance.now()
    const passed = local - this.checked
    this.fade(passed)
    this.checked = local
    if (this.eased !== null) this.eased += passed

    const before = this.fields.map((field: K): number =>
      EntityPredictor.read(this.guess, field),
    )
    this.applied = turn
    this.known = [...values]
    this.pending = this.pending.filter((input: I): boolean => input.turn > turn)
    for (const [index, value] of values.entries()) {
      this.guess.sync.values[index] = value
    }

    for (const input of this.pending) this.step(this.guess, input)
    this.correct(before)
  }

  /**
   * Takes note of how wrong the guess was
   * @param before where the guess was
   */
  private correct(before: readonly number[]): void {
    let distance = 0
    for (const [index, field] of this.fields.entries()) {
      const step =
        (before[index] ?? 0) - EntityPredictor.read(this.guess, field)
      const error = (this.errors[index] ?? 0) + step
      this.errors[index] = error
      distance += error * error
    }

    if (distance > this.jump * this.jump) this.errors.fill(0)
  }

  /**
   * Eases the errors towards zero
   * @param passed time since the last time in ms
   */
  private fade(passed: number): void {
    const eased = passed > 0 ? Math.exp((-3 * passed) / this.ease) : 1
    const left = this.ease === 0 ? 0 : eased
    for (let index = 0; index < this.errors.length; index++) {
      this.errors[index] = (this.errors[index] ?? 0) * left
    }
  }

  /**
   * Copies an entity
   * @param entity the entity
   */
  private static copy<E extends AnyEntity>(entity: E): E {
    const values: Record<string, unknown> = {}
    for (const [index, slot] of entity.sync.layout.slots.entries()) {
      values[slot.name] = entity.sync.values[index]
    }

    const copy = (entity.constructor as unknown as EntityType<E>).from(values)
    copy.sync.id = entity.id
    return copy
  }

  /**
   * Reads a number field
   * @param entity the entity
   * @param field the field's name
   */
  private static read(entity: AnyEntity, field: string): number {
    return (entity as unknown as Readonly<Record<string, number>>)[field] ?? 0
  }

  /**
   * What's wrong with the options, or null
   * @param options what to predict and how
   */
  private static refusal<E extends AnyEntity, I extends TurnPacket>(
    options: PredictorOptions<E, I, string>,
  ): string | null {
    const { ease, jump } = options
    if (ease !== undefined && !(Number.isFinite(ease) && ease >= 0)) {
      return 'Ease is invalid'
    }

    return jump !== undefined && !(jump > 0) ? 'Jump is invalid' : null
  }
}
