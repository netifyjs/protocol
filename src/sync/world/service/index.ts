import type { Protocol } from '../../../protocol/index.ts'
import type { Session } from '../../../session/client/index.ts'
import type { AnyEntity } from '../../any/index.ts'
import { type PlayerNamer, WorldProbe, WorldPulse } from '../../probe/index.ts'
import { WorldEngine } from '../engine/index.ts'
import { News } from '../../../news/index.ts'
import type { SyncWorldOptions, WatchOptions } from '../options/index.ts'
import { SyncViewer } from '../viewer/index.ts'

/**
 * Entities, and the players who see them
 * @class
 */
export class SyncWorld {
  /**
   * What tools call it, or null
   */
  public readonly name: string | null

  /**
   * Keeps the entities and packs their changes
   */
  private readonly engine: WorldEngine

  /**
   * Timer between ticks, or null
   */
  private timer: ReturnType<typeof setInterval> | null

  /**
   * @param engine keeps the entities and packs their changes
   * @param name what tools call it, or null
   */
  private constructor(engine: WorldEngine, name: string | null) {
    this.name = name
    this.engine = engine
    this.timer = null
  }

  /**
   * Opens an empty world
   * @param protocol server protocol with entities on it
   * @param options how the world is set up
   */
  public static of(
    protocol: Protocol,
    options: SyncWorldOptions = {},
  ): SyncWorld {
    const world = new SyncWorld(
      WorldEngine.of(protocol, options),
      options.name ?? null,
    )

    News.world(world)
    return world
  }

  /**
   * What the library keeps track of here
   */
  public get internals(): WorldEngine {
    return this.engine
  }

  /**
   * Measures what it sends and to whom
   * @param namer names the players
   */
  public probe(namer: PlayerNamer = (): null => null): WorldProbe {
    return new WorldProbe(this.engine, namer)
  }

  /**
   * Counts its ticks and bytes
   */
  public pulse(): WorldPulse {
    return new WorldPulse(this.engine.observers)
  }

  /**
   * How many entities are in it
   */
  public get size(): number {
    return this.engine.size
  }

  /**
   * How many players look at it
   */
  public get watching(): number {
    return this.engine.watching
  }

  /**
   * Tick that carries the next changes
   */
  public get now(): number {
    return this.engine.now
  }

  /**
   * World time of the newest tick in ms
   */
  public get time(): number {
    return this.engine.time
  }

  /**
   * Finds an entity by id, or null
   * @param id the entity's id
   */
  public get(id: number): AnyEntity | null {
    return this.engine.get(id)
  }

  /**
   * Whether an entity is in it
   * @param entity the entity
   */
  public has(entity: AnyEntity): boolean {
    return this.engine.has(entity)
  }

  /**
   * Every entity in it
   */
  public all(): IterableIterator<AnyEntity> {
    return this.engine.all()
  }

  /**
   * Puts an entity in
   * @param entity the entity
   */
  public add<E extends AnyEntity>(entity: E): E {
    return this.engine.add<E>(entity)
  }

  /**
   * Takes an entity out
   * @param entity the entity
   */
  public delete(entity: AnyEntity): boolean {
    return this.engine.delete(entity)
  }

  /**
   * Whether a player's client can show entities
   * @param session the player
   */
  public supports(session: Session): boolean {
    return this.engine.supports(session)
  }

  /**
   * Starts sending a player what they can see, instead of any world before
   * @param session the player
   * @param options what they get to see
   */
  public watch(session: Session, options: WatchOptions = {}): SyncViewer {
    return new SyncViewer(this.engine.watch(session, options))
  }

  /**
   * Clears a player's view
   * @param session the player
   */
  public unwatch(session: Session): boolean {
    return this.engine.unwatch(session)
  }

  /**
   * Tells a player's client which of its inputs are in
   * @param session the player
   * @param turn number of the newest one
   */
  public confirm(session: Session, turn: number): void {
    if (!Number.isSafeInteger(turn) || turn < 0) {
      throw new Error('Turn is invalid')
    }

    const { internals } = session
    internals.turn = Math.max(internals.turn, turn)
  }

  /**
   * Calls back after each tick
   * @param listener called with the world time
   */
  public onTick(listener: (time: number) => void): () => void {
    return this.engine.onTick(listener)
  }

  /**
   * Sends every player what changed since the last tick
   */
  public tick(): void {
    this.engine.tick()
  }

  /**
   * Ticks on a timer
   * @param interval ms between ticks
   */
  public start(interval: number): this {
    if (!Number.isFinite(interval) || interval <= 0) {
      throw new Error('Interval is invalid')
    }

    if (this.timer !== null) throw new Error('World is already ticking')

    this.timer = setInterval((): void => {
      this.engine.tick()
    }, interval)
    return this
  }

  /**
   * Stops the timer
   */
  public stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }
}
