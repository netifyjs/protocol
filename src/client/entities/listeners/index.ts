import type { AnyEntity } from '../../../sync/any/index.ts'
import type { LeaveReason } from '../reason/index.ts'

/**
 * Called for an entity that came into view
 */
export type EnterListener<E> = (entity: E) => void

/**
 * Called for an entity that changed
 */
export type ChangeListener<E> = (entity: E, fields: ReadonlySet<string>) => void

/**
 * Called for an entity that went away
 */
export type LeaveListener<E> = (entity: E, reason: LeaveReason) => void

/**
 * Something to tell listeners once a frame is in
 */
export type EntityNews = {
  /**
   * Entity it's about
   */
  readonly entity: AnyEntity

  /**
   * Fields that changed, or null
   */
  readonly fields: ReadonlySet<string> | null

  /**
   * Why it went away, or null
   */
  readonly reason: LeaveReason | null
}

/**
 * Entity listeners by class
 * @class
 */
export class EntityListeners {
  /**
   * Called for arrivals
   */
  private readonly enters: Map<unknown, Set<EnterListener<AnyEntity>>>

  /**
   * Called for changes
   */
  private readonly changes: Map<unknown, Set<ChangeListener<AnyEntity>>>

  /**
   * Called for departures
   */
  private readonly leaves: Map<unknown, Set<LeaveListener<AnyEntity>>>

  /**
   * Called after each frame
   */
  private readonly ticks: Set<(tick: number) => void>

  /**
   * Starts with none
   */
  public constructor() {
    this.enters = new Map<unknown, Set<EnterListener<AnyEntity>>>()
    this.changes = new Map<unknown, Set<ChangeListener<AnyEntity>>>()
    this.leaves = new Map<unknown, Set<LeaveListener<AnyEntity>>>()
    this.ticks = new Set<(tick: number) => void>()
  }

  /**
   * Listens for arrivals
   * @param type entity class
   * @param listener called with each one
   */
  public onEnter(
    type: unknown,
    listener: EnterListener<AnyEntity>,
  ): () => void {
    return EntityListeners.add<EnterListener<AnyEntity>>(
      this.enters,
      type,
      listener,
    )
  }

  /**
   * Listens for changes
   * @param type entity class
   * @param listener called with each one
   */
  public onChange(
    type: unknown,
    listener: ChangeListener<AnyEntity>,
  ): () => void {
    return EntityListeners.add<ChangeListener<AnyEntity>>(
      this.changes,
      type,
      listener,
    )
  }

  /**
   * Listens for departures
   * @param type entity class
   * @param listener called with each one
   */
  public onLeave(
    type: unknown,
    listener: LeaveListener<AnyEntity>,
  ): () => void {
    return EntityListeners.add<LeaveListener<AnyEntity>>(
      this.leaves,
      type,
      listener,
    )
  }

  /**
   * Listens for frames
   * @param listener called with the tick each one is from
   */
  public onTick(listener: (tick: number) => void): () => void {
    this.ticks.add(listener)

    return (): void => {
      this.ticks.delete(listener)
    }
  }

  /**
   * Whether anybody listens for changes to a class
   * @param type entity class
   */
  public hearsChanges(type: unknown): boolean {
    return this.changes.has(type)
  }

  /**
   * Passes news on
   * @param news what happened
   */
  public tell(news: EntityNews): void {
    const { entity, fields, reason } = news
    const type: unknown = entity.constructor
    if (reason !== null) {
      for (const listener of this.leaves.get(type) ?? []) {
        listener(entity, reason)
      }
    } else if (fields !== null) {
      for (const listener of this.changes.get(type) ?? []) {
        listener(entity, fields)
      }
    } else {
      for (const listener of this.enters.get(type) ?? []) listener(entity)
    }
  }

  /**
   * Tells everyone a frame is in
   * @param tick tick it's from
   */
  public tellTick(tick: number): void {
    for (const listener of this.ticks) listener(tick)
  }

  /**
   * Adds a listener for one class
   * @param sets listeners by class
   * @param type entity class
   * @param listener the listener
   */
  private static add<L>(
    sets: Map<unknown, Set<L>>,
    type: unknown,
    listener: L,
  ): () => void {
    let set = sets.get(type)
    if (set === undefined) {
      set = new Set<L>()
      sets.set(type, set)
    }

    set.add(listener)

    return (): void => {
      set.delete(listener)
      if (set.size === 0 && sets.get(type) === set) sets.delete(type)
    }
  }
}
