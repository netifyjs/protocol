import type { SyncClock } from '../clock/index.ts'
import type { EntityLayout } from '../layout/index.ts'

/**
 * Values of one entity and the tick each last changed on
 * @class
 */
export class EntityRecord {
  /**
   * The entity's fields
   */
  public readonly layout: EntityLayout

  /**
   * Values in wire order
   */
  public readonly values: unknown[]

  /**
   * Tick each value last changed on
   */
  public readonly changed: number[]

  /**
   * Tick of the newest change
   */
  public latest: number

  /**
   * Tick of the newest change before that
   */
  public previous: number

  /**
   * Number the world knows it by, or 0
   */
  public id: number

  /**
   * Clock of the world it's in, or null
   */
  private clock: SyncClock | null

  /**
   * @param layout the entity's fields
   * @param input each field's value by name
   */
  public constructor(
    layout: EntityLayout,
    input: Readonly<Record<string, unknown>>,
  ) {
    this.layout = layout
    this.values = layout.fill(input)
    this.changed = this.values.map((): number => 0)
    this.latest = 0
    this.previous = 0
    this.id = 0
    this.clock = null
  }

  /**
   * Whether it's in a world
   */
  public get isPlaced(): boolean {
    return this.clock !== null
  }

  /**
   * Puts it in a world
   * @param id number in that world
   * @param clock the world's clock
   */
  public place(id: number, clock: SyncClock): void {
    this.id = id
    this.clock = clock
    this.changed.fill(clock.now)
    this.latest = clock.now
    this.previous = clock.now
  }

  /**
   * Takes it out of its world
   */
  public lift(): void {
    this.clock = null
  }

  /**
   * Changes one value
   * @param index place in wire order
   * @param value what it becomes
   */
  public set(index: number, value: unknown): void {
    const before = this.values[index]
    if (before === value) return

    const slot = this.layout.slots[index]
    if (slot === undefined) throw new RangeError('Field is unknown')

    const reason = slot.field.refusal(value)
    if (reason !== null) throw new Error(reason)

    this.values[index] = value
    if (this.clock === null || slot.equal(before, value)) return

    const { now } = this.clock
    this.changed[index] = now
    if (this.latest === now) return

    this.previous = this.latest
    this.latest = now
  }
}
