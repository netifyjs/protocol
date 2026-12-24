import type { AnyEntity } from '../../../sync/any/index.ts'
import type { EntityType } from '../../../sync/entity/index.ts'
import type {
  ChangeListener,
  EnterListener,
  LeaveListener,
} from '../listeners/index.ts'
import type { EntityStore } from '../store/index.ts'

/**
 * Entities the player can see right now
 * @class
 */
export class ClientEntities {
  /**
   * Keeps them up to date
   */
  private readonly store: EntityStore

  /**
   * @param store keeps them up to date
   */
  public constructor(store: EntityStore) {
    this.store = store
  }

  /**
   * How many there are
   */
  public get size(): number {
    return this.store.entities.size
  }

  /**
   * Server tick of the newest values
   */
  public get tick(): number {
    return this.store.tick
  }

  /**
   * Number of the view, higher each time it starts over
   */
  public get view(): number {
    return this.store.views
  }

  /**
   * World time of the newest values in ms
   */
  public get time(): number {
    return this.store.time
  }

  /**
   * Newest input the server has applied, or 0
   */
  public get turn(): number {
    return this.store.turn
  }

  /**
   * Finds one by id, or null
   * @param id the entity's id
   */
  public get(id: number): AnyEntity | null {
    return this.store.entities.get(id) ?? null
  }

  /**
   * Every one of a class
   * @param type entity class
   */
  public *all<E extends AnyEntity>(type: EntityType<E>): IterableIterator<E> {
    const wanted: unknown = type
    for (const entity of this.store.entities.values()) {
      if (entity.constructor === wanted) yield entity as E
    }
  }

  /**
   * Calls back for each one that comes into view
   * @param type entity class
   * @param listener called with the entity
   */
  public onEnter<E extends AnyEntity>(
    type: EntityType<E>,
    listener: EnterListener<E>,
  ): () => void {
    return this.store.listeners.onEnter(
      type,
      listener as EnterListener<AnyEntity>,
    )
  }

  /**
   * Calls back for each one that changes
   * @param type entity class
   * @param listener called with the entity and the fields that changed
   */
  public onChange<E extends AnyEntity>(
    type: EntityType<E>,
    listener: ChangeListener<E>,
  ): () => void {
    return this.store.listeners.onChange(
      type,
      listener as ChangeListener<AnyEntity>,
    )
  }

  /**
   * Calls back for each one that goes away
   * @param type entity class
   * @param listener called with the entity and why it went
   */
  public onLeave<E extends AnyEntity>(
    type: EntityType<E>,
    listener: LeaveListener<E>,
  ): () => void {
    return this.store.listeners.onLeave(
      type,
      listener as LeaveListener<AnyEntity>,
    )
  }

  /**
   * Calls back after each update from the server
   * @param listener called with the server tick
   */
  public onTick(listener: (tick: number) => void): () => void {
    return this.store.listeners.onTick(listener)
  }
}
