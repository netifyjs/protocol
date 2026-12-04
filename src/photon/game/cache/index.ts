import { CacheFilter } from '../../balancing/pun/filter/index.ts'
import type { PhotonHashtable } from '../../binary/hashtable/index.ts'
import { Kind } from '../../binary/kind/index.ts'
import { PhotonValue } from '../../binary/value/index.ts'
import { PropertyBag } from '../bag/index.ts'
import { Fault } from '../fault/index.ts'

/**
 * An event a room keeps for later joiners
 */
export type CachedEvent = {
  /**
   * Actor number joiners see as the sender, 0 for nobody
   */
  readonly actor: number

  /**
   * Event code
   */
  readonly code: number

  /**
   * Content, or null
   */
  readonly data: PhotonValue | null
}

/**
 * One slice of a room cache with its index
 */
export type CacheSlice = {
  /**
   * Index of the slice
   */
  readonly index: number

  /**
   * Its events, oldest first
   */
  readonly events: readonly CachedEvent[]
}

/**
 * The sliced event cache of one room
 * @class
 */
export class RoomCache {
  /**
   * Whether the limit was passed and caching stopped
   */
  public discarded: boolean

  /**
   * Index new events go to
   */
  public current: number

  /**
   * Events by slice index
   */
  private readonly slices: Map<number, CachedEvent[]>

  /**
   * Most events it may hold
   */
  private readonly limit: number

  /**
   * Most slices it may have
   */
  private readonly sliceLimit: number

  /**
   * @param limit most events it may hold
   * @param sliceLimit most slices it may have
   */
  public constructor(limit: number, sliceLimit: number) {
    this.discarded = false
    this.current = 0
    this.slices = new Map<number, CachedEvent[]>([[0, []]])
    this.limit = limit
    this.sliceLimit = sliceLimit
  }

  /**
   * How many events it holds
   */
  public get size(): number {
    let size = 0
    for (const events of this.slices.values()) {
      size += events.length
    }

    return size
  }

  /**
   * Whether a slice exists
   * @param index which slice
   */
  public has(index: number): boolean {
    return this.slices.has(index)
  }

  /**
   * Keeps an event in the current slice
   * @param actor actor number joiners see as the sender
   * @param code event code
   * @param data content, or null
   */
  public add(actor: number, code: number, data: PhotonValue | null): void {
    const event: CachedEvent = { actor, code, data }

    this.slice(this.current).push(event)
    if (this.size <= this.limit) return

    this.discard()
  }

  /**
   * Drops the events a removal request picks
   * @param code event code to match, 0 for any
   * @param actors senders to match, or null
   * @param data content to match, or null
   */
  public remove(
    code: number,
    actors: readonly number[] | null,
    data: PhotonValue | null,
  ): void {
    const senders = actors === null || actors.length === 0 ? null : actors

    this.keep(
      (event: CachedEvent): boolean =>
        (code !== 0 && event.code !== code) ||
        (senders !== null && !senders.includes(event.actor)) ||
        !CacheFilter.matches(data, event.data),
    )
  }

  /**
   * Drops the events of actors that aren't connected
   * @param present numbers of the connected actors
   */
  public prune(present: ReadonlySet<number>): void {
    this.keep(
      (event: CachedEvent): boolean =>
        event.actor === 0 || present.has(event.actor),
    )
  }

  /**
   * Drops the events of one actor
   * @param actor its number
   */
  public forget(actor: number): void {
    this.keep((event: CachedEvent): boolean => event.actor !== actor)
  }

  /**
   * Moves on to the next slice, or says why not
   */
  public increase(): Fault | null {
    return this.move(this.current + 1)
  }

  /**
   * Makes a slice the current one, or says why not
   * @param index which slice
   */
  public move(index: number): Fault | null {
    if (!this.slices.has(index) && this.slices.size >= this.sliceLimit) {
      return Fault.invalid(
        'Slice limit is exceeded. Limit is {0}',
        this.sliceLimit,
      )
    }

    this.slice(index)
    this.current = index

    return null
  }

  /**
   * Drops one slice, or says why not
   * @param index which slice
   */
  public purge(index: number): Fault | null {
    if (index === this.current) {
      return Fault.invalid('Purging of current slice={0} not allowed.', index)
    }

    this.slices.delete(index)
    return null
  }

  /**
   * Drops every slice below an index, or says why not
   * @param index first slice to keep
   */
  public purgeBelow(index: number): Fault | null {
    if (this.current <= index) {
      return Fault.invalid(
        'Purging uo to current slice={0} not allowed.',
        index,
      )
    }

    for (const known of [...this.slices.keys()]) {
      if (known < index) this.slices.delete(known)
    }

    return null
  }

  /**
   * The slices a joiner gets, lowest index first
   * @param from first index to send
   */
  public replay(from: number): readonly CacheSlice[] {
    return [...this.slices.entries()]
      .filter((entry: [number, CachedEvent[]]): boolean => entry[0] >= from)
      .sort(
        (
          left: [number, CachedEvent[]],
          right: [number, CachedEvent[]],
        ): number => left[0] - right[0],
      )
      .map<CacheSlice>((entry: [number, CachedEvent[]]): CacheSlice => ({
        index: entry[0],
        events: [...entry[1]],
      }))
  }

  /**
   * Every slice that holds events, lowest index first
   */
  public filled(): readonly CacheSlice[] {
    return this.replay(Number.NEGATIVE_INFINITY).filter(
      (slice: CacheSlice): boolean => slice.events.length > 0,
    )
  }

  /**
   * Puts saved slices in place of what's there under their indexes
   * @param slices slices as they were saved, or null
   * @param current index new events go to
   */
  public load(slices: readonly CacheSlice[] | null, current: number): void {
    for (const slice of slices ?? []) {
      this.slices.set(slice.index, [...slice.events])
    }

    this.slice(current)
    this.current = current
  }

  /**
   * Empties every slice and stops caching
   */
  private discard(): void {
    this.discarded = true
    for (const events of this.slices.values()) {
      events.length = 0
    }
  }

  /**
   * The events of a slice, made if missing
   * @param index which slice
   */
  private slice(index: number): CachedEvent[] {
    const known = this.slices.get(index)
    if (known !== undefined) return known

    const events: CachedEvent[] = []
    this.slices.set(index, events)

    return events
  }

  /**
   * Keeps only the events a test passes, in every slice
   * @param wanted says whether an event stays
   */
  private keep(wanted: (event: CachedEvent) => boolean): void {
    for (const [index, events] of this.slices) {
      this.slices.set(index, events.filter(wanted))
    }
  }
}

/**
 * The events actors keep about themselves, one per actor and code
 * @class
 */
export class ActorCache {
  /**
   * Whether the limit was passed and caching stopped
   */
  public discarded: boolean

  /**
   * Content by event code, by actor number
   */
  private readonly entries: Map<number, Map<number, PhotonHashtable>>

  /**
   * Most events it may hold
   */
  private readonly limit: number

  /**
   * Events counted so far
   */
  private count: number

  /**
   * @param limit most events it may hold
   */
  public constructor(limit: number) {
    this.discarded = false
    this.entries = new Map<number, Map<number, PhotonHashtable>>()
    this.limit = limit
    this.count = 0
  }

  /**
   * Whether content suits this cache
   * @param data content of an event, or null
   */
  public static suits(data: PhotonValue | null): boolean {
    return data === null || data.kind === Kind.NULL || data.table() !== null
  }

  /**
   * Writes the keys of an event into what the actor already keeps
   * @param actor number of the sender
   * @param code event code
   * @param data content, or null
   */
  public merge(actor: number, code: number, data: PhotonValue | null): void {
    const table = data?.table() ?? null
    if (table === null) {
      this.remove(actor, code)
      return
    }

    const events = this.events(actor)
    const kept = events.get(code)
    if (kept === undefined) {
      events.set(code, PropertyBag.copy(table))
      this.counted()
      return
    }

    for (const [key, value] of table.entries()) {
      if (value.kind === Kind.NULL) {
        kept.delete(key)
      } else {
        kept.set(key, value)
      }
    }
  }

  /**
   * Keeps an event in place of what the actor kept under its code
   * @param actor number of the sender
   * @param code event code
   * @param data content, or null
   */
  public replace(actor: number, code: number, data: PhotonValue | null): void {
    const table = data?.table() ?? null
    if (table === null) {
      this.entries.get(actor)?.delete(code)
      return
    }

    this.events(actor).set(code, PropertyBag.copy(table))
  }

  /**
   * Drops what an actor keeps under a code
   * @param actor number of the sender
   * @param code event code
   */
  public remove(actor: number, code: number): void {
    if (this.entries.get(actor)?.delete(code) !== true) return
    this.count = Math.max(0, this.count - 1)
  }

  /**
   * Drops everything an actor keeps
   * @param actor its number
   */
  public forget(actor: number): void {
    const events = this.entries.get(actor)
    if (events === undefined) return

    this.count = Math.max(0, this.count - events.size)
    this.entries.delete(actor)
  }

  /**
   * Every kept event, by actor then by rising code
   */
  public replay(): readonly CachedEvent[] {
    const events: CachedEvent[] = []

    for (const [actor, kept] of this.entries) {
      const codes = [...kept.keys()].sort(
        (left: number, right: number): number => left - right,
      )

      for (const code of codes) {
        const table = kept.get(code)
        if (table === undefined) continue

        const event: CachedEvent = {
          actor,
          code,
          data: PhotonValue.hashtable(PropertyBag.copy(table)),
        }
        events.push(event)
      }
    }

    return events
  }

  /**
   * What one actor keeps, made if missing
   * @param actor its number
   */
  private events(actor: number): Map<number, PhotonHashtable> {
    const known = this.entries.get(actor)
    if (known !== undefined) return known

    const events = new Map<number, PhotonHashtable>()
    this.entries.set(actor, events)

    return events
  }

  /**
   * Counts a new event and stops caching past the limit
   */
  private counted(): void {
    this.count += 1
    if (this.count <= this.limit) return

    this.discarded = true
    this.entries.clear()
  }
}
