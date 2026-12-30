import type { WorldEntry } from '../entry/index.ts'

/**
 * Part of the map a square covers
 */
export type SquareBounds = {
  /**
   * Which part it is, or -1
   */
  readonly key: number

  /**
   * Start of the first axis
   */
  readonly left: number

  /**
   * Start of the second axis
   */
  readonly top: number

  /**
   * End of the first axis
   */
  readonly right: number

  /**
   * End of the second axis
   */
  readonly bottom: number
}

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
   * Where it starts on the first axis
   */
  private readonly left: number

  /**
   * Where it starts on the second axis
   */
  private readonly top: number

  /**
   * Where it ends on the first axis
   */
  private readonly right: number

  /**
   * Where it ends on the second axis
   */
  private readonly bottom: number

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
   * @param bounds part of the map it covers
   */
  public constructor(bounds: SquareBounds) {
    this.key = bounds.key
    this.left = bounds.left
    this.top = bounds.top
    this.right = bounds.right
    this.bottom = bounds.bottom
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
   * Whether a position falls in it
   * @param x first axis
   * @param y second axis
   */
  public holds(x: number, y: number): boolean {
    return x >= this.left && x < this.right && y >= this.top && y < this.bottom
  }

  /**
   * Whether any of it is close enough to a position
   * @param x first axis
   * @param y second axis
   * @param reach how far counts
   */
  public touches(x: number, y: number, reach: number): boolean {
    const across = Math.max(0, this.left - x, x - this.right)
    const down = Math.max(0, this.top - y, y - this.bottom)
    return across * across + down * down <= reach * reach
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
