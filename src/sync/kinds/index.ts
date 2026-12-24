import { EntityStore } from '../../client/entities/store/index.ts'
import type { AnyEntity } from '../any/index.ts'
import type { EntityType } from '../entity/index.ts'
import { EntityKind } from '../kind/index.ts'

/**
 * Entity classes a protocol knows
 * @class
 */
export class EntityKinds {
  /**
   * Largest number a class can have
   */
  private static readonly largest: number = 0xffff

  /**
   * Kinds by number
   */
  private readonly numbers: Map<number, EntityKind>

  /**
   * Kinds by class
   */
  private readonly types: Map<unknown, EntityKind>

  /**
   * Starts with none
   */
  public constructor() {
    this.numbers = new Map<number, EntityKind>()
    this.types = new Map<unknown, EntityKind>()
  }

  /**
   * Every kind, in the order they were added
   */
  public get all(): readonly EntityKind[] {
    return [...this.numbers.values()]
  }

  /**
   * Adds an entity class
   * @param number number on the wire
   * @param type the entity class
   */
  public add<E extends AnyEntity>(number: number, type: EntityType<E>): void {
    const reason = this.refusal(number, type)
    if (reason !== null) throw new Error(reason)

    const kind = new EntityKind(number, type)
    this.numbers.set(number, kind)
    this.types.set(type, kind)
  }

  /**
   * Finds a kind by number, or null
   * @param number number on the wire
   */
  public find(number: number): EntityKind | null {
    return this.numbers.get(number) ?? null
  }

  /**
   * Finds an entity's kind, or null
   * @param entity the entity
   */
  public of(entity: AnyEntity): EntityKind | null {
    return this.types.get(entity.constructor) ?? null
  }

  /**
   * Whether another protocol gives the same classes the same numbers
   * @param other the other protocol's kinds
   */
  public matches(other: EntityKinds): boolean {
    if (this === other) return true
    if (this.numbers.size !== other.numbers.size) return false

    return this.all.every(
      (kind: EntityKind): boolean =>
        other.find(kind.number)?.type === kind.type,
    )
  }

  /**
   * Starts a client's copies of them
   */
  public copies(): EntityStore {
    return new EntityStore(this)
  }

  /**
   * What stops a class being added, or null
   * @param number number on the wire
   * @param type the entity class
   */
  private refusal(number: number, type: unknown): string | null {
    if (
      !Number.isInteger(number) ||
      number < 0 ||
      number > EntityKinds.largest
    ) {
      return 'Entity number is out of range'
    }

    if (this.numbers.has(number)) return 'Entity number is already used'
    if (this.types.has(type)) return 'Entity is already registered'

    return null
  }
}
