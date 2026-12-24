import type { WorldEntry } from '../entry/index.ts'

/**
 * Entities standing in one part of the map
 * @class
 */
export class SyncSquare {
  /**
   * Which part of the map it is, or -1
   */
  public readonly key: number

  /**
   * The entities
   */
  public readonly entries: WorldEntry[]

  /**
   * Where each one stands on the first axis
   */
  public readonly across: number[]

  /**
   * Where each one stands on the second axis
   */
  public readonly down: number[]

  /**
   * @param key which part of the map it is, or -1
   */
  public constructor(key: number) {
    this.key = key
    this.entries = []
    this.across = []
    this.down = []
  }

  /**
   * Whether nothing stands in it
   */
  public get isEmpty(): boolean {
    return this.entries.length === 0
  }

  /**
   * Puts an entity in, or moves it within the square
   * @param entry the entity
   * @param x first axis
   * @param y second axis
   */
  public put(entry: WorldEntry, x: number, y: number): void {
    if (entry.square !== this) {
      entry.square?.remove(entry)
      entry.square = this
      entry.slot = this.entries.length
      this.entries.push(entry)
    }

    this.across[entry.slot] = x
    this.down[entry.slot] = y
  }

  /**
   * Takes an entity out
   * @param entry the entity
   */
  public remove(entry: WorldEntry): void {
    const { slot } = entry
    const last = this.entries.pop()
    const x = this.across.pop()
    const y = this.down.pop()
    entry.square = null
    if (last === undefined || last === entry) return

    this.entries[slot] = last
    this.across[slot] = x ?? 0
    this.down[slot] = y ?? 0
    last.slot = slot
  }
}
