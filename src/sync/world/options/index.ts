import type { AnyEntity } from '../../any/index.ts'
import type { SyncPoint } from '../point/index.ts'

/**
 * How a world is set up
 */
export type SyncWorldOptions = {
  /**
   * What tools call it
   */
  readonly name?: string

  /**
   * Where an entity stands, or null
   */
  readonly at?: (entity: AnyEntity) => SyncPoint | null

  /**
   * Width of a grid square, 100 by default
   */
  readonly cell?: number
}

/**
 * What one player gets to see
 */
export type WatchOptions = {
  /**
   * What they stay close to, usually their own entity
   */
  readonly near?: AnyEntity | SyncPoint

  /**
   * Entity they steer
   */
  readonly own?: AnyEntity

  /**
   * How far they see
   */
  readonly range?: number

  /**
   * Extra distance before something disappears, a tenth of the range by default
   */
  readonly margin?: number

  /**
   * Whether they may see an entity at all
   */
  readonly sees?: (entity: AnyEntity) => boolean

  /**
   * Most bytes a tick, 32 KiB by default
   */
  readonly maxBytes?: number
}
