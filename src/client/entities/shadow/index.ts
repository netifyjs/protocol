import type { AnyEntity } from '../../../sync/any/index.ts'
import type { EntityKind } from '../../../sync/kind/index.ts'

/**
 * An entity as the client has it
 * @class
 */
export class EntityShadow {
  /**
   * The copy
   */
  public readonly entity: AnyEntity

  /**
   * Its class
   */
  public readonly kind: EntityKind

  /**
   * Tick of its newest full copy
   */
  public tick: number

  /**
   * Tick each field is from
   */
  public readonly ticks: number[]

  /**
   * @param entity the copy
   * @param kind its class
   * @param tick tick it came into view
   */
  public constructor(entity: AnyEntity, kind: EntityKind, tick: number) {
    this.entity = entity
    this.kind = kind
    this.tick = tick
    this.ticks = kind.names.map((): number => tick)
  }
}
