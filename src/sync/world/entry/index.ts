import type { AnyEntity } from '../../any/index.ts'
import type { EntityKind } from '../../kind/index.ts'
import type { EntityRecord } from '../../record/index.ts'
import type { WorldPart } from '../part/index.ts'
import type { SyncSquare } from '../square/index.ts'

/**
 * An entity's place in a world
 * @class
 */
export class WorldEntry {
  /**
   * The entity
   */
  public readonly entity: AnyEntity

  /**
   * Its values
   */
  public readonly record: EntityRecord

  /**
   * Its class
   */
  public readonly kind: EntityKind

  /**
   * Number in the world
   */
  public readonly id: number

  /**
   * Whether it left the world
   */
  public gone: boolean

  /**
   * Square it stands in, or null
   */
  public square: SyncSquare | null

  /**
   * Place in the square
   */
  public slot: number

  /**
   * Look that last found it in view
   */
  public look: number

  /**
   * Place in that player's list
   */
  public place: number

  /**
   * Tick the packed update is for
   */
  public partTick: number

  /**
   * Tick the packed update counts from
   */
  public partSince: number

  /**
   * First byte of the packed update
   */
  public partAt: number

  /**
   * Bytes in the packed update
   */
  public partSize: number

  /**
   * Bit for each field in the packed update
   */
  public partMask: number

  /**
   * Another packed update for later, or null
   */
  public spare: WorldPart | null

  /**
   * Tick the full copy is for
   */
  public wholeTick: number

  /**
   * First byte of the full copy
   */
  public wholeAt: number

  /**
   * Bytes in the full copy
   */
  public wholeSize: number

  /**
   * @param entity the entity
   * @param kind its class
   * @param id number in the world
   */
  public constructor(entity: AnyEntity, kind: EntityKind, id: number) {
    this.entity = entity
    this.record = entity.sync
    this.kind = kind
    this.id = id
    this.gone = false
    this.square = null
    this.slot = 0
    this.look = 0
    this.place = 0
    this.partTick = 0
    this.partSince = 0
    this.partAt = 0
    this.partSize = 0
    this.partMask = 0
    this.spare = null
    this.wholeTick = 0
    this.wholeAt = 0
    this.wholeSize = 0
  }
}
