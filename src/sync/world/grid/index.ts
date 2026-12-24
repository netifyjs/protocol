import type { WorldEntry } from '../entry/index.ts'
import type { SyncPoint } from '../point/index.ts'
import { SyncSquare } from '../square/index.ts'

/**
 * Entities sorted into squares by where they stand
 * @class
 */
export class SyncGrid {
  /**
   * Squares each way from the middle
   */
  private static readonly half: number = 2 ** 25

  /**
   * Ticks between clean-ups
   */
  private static readonly tidyEvery: number = 64

  /**
   * Entities within range of the last scan
   */
  public readonly near: WorldEntry[]

  /**
   * Entities a little further out
   */
  public readonly fringe: WorldEntry[]

  /**
   * Width of a square
   */
  private readonly cell: number

  /**
   * Squares by position
   */
  private readonly squares: Map<number, SyncSquare>

  /**
   * Entities with no position
   */
  private readonly nowhere: SyncSquare

  /**
   * @param cell width of a square
   */
  public constructor(cell: number) {
    this.near = []
    this.fringe = []
    this.cell = cell
    this.squares = new Map<number, SyncSquare>()
    this.nowhere = new SyncSquare(-1)
  }

  /**
   * Puts an entity where it stands now
   * @param entry the entity
   * @param point where it stands, or null
   */
  public place(entry: WorldEntry, point: SyncPoint | null): void {
    if (point === null) {
      this.nowhere.put(entry, 0, 0)
      return
    }

    const { x, y } = point
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error('Position is invalid')
    }

    const key = this.key(this.column(x), this.column(y))
    if (entry.square?.key === key) {
      entry.square.put(entry, x, y)
      return
    }

    let square = this.squares.get(key)
    if (square === undefined) {
      square = new SyncSquare(key)
      this.squares.set(key, square)
    }

    square.put(entry, x, y)
  }

  /**
   * Drops empty squares now and then
   * @param tick the current tick
   */
  public tidy(tick: number): void {
    if (tick % SyncGrid.tidyEvery !== 0) return

    for (const [key, square] of this.squares) {
      if (square.isEmpty) this.squares.delete(key)
    }
  }

  /**
   * Finds everything around a point
   * @param point the middle
   * @param range how far counts as near
   * @param reach how far to look
   */
  public scan(point: SyncPoint, range: number, reach: number): void {
    this.near.length = 0
    this.fringe.length = 0
    for (const entry of this.nowhere.entries) this.near.push(entry)

    const left = this.column(point.x - reach)
    const right = this.column(point.x + reach)
    const top = this.column(point.y - reach)
    const bottom = this.column(point.y + reach)

    if ((right - left + 1) * (bottom - top + 1) > this.squares.size) {
      for (const square of this.squares.values()) {
        this.sift(square, point, range, reach)
      }

      return
    }

    for (let column = left; column <= right; column++) {
      for (let row = top; row <= bottom; row++) {
        const square = this.squares.get(this.key(column, row))
        if (square !== undefined) this.sift(square, point, range, reach)
      }
    }
  }

  /**
   * Picks what's close enough out of a square
   * @param square the square
   * @param point the middle
   * @param range how far counts as near
   * @param reach how far to look
   */
  private sift(
    square: SyncSquare,
    point: SyncPoint,
    range: number,
    reach: number,
  ): void {
    const { entries, across, down } = square
    const { x, y } = point
    const inner = range * range
    const outer = reach * reach

    for (let index = 0; index < entries.length; index++) {
      const width = (across[index] ?? 0) - x
      const height = (down[index] ?? 0) - y
      const distance = width * width + height * height
      if (distance > outer) continue

      const entry = entries[index]
      if (entry === undefined) continue

      if (distance <= inner) this.near.push(entry)
      else this.fringe.push(entry)
    }
  }

  /**
   * Column or row a position falls in
   * @param position where on the axis
   */
  private column(position: number): number {
    const { half } = SyncGrid
    return Math.max(-half, Math.min(half - 1, Math.floor(position / this.cell)))
  }

  /**
   * One number for a square
   * @param column its column
   * @param row its row
   */
  private key(column: number, row: number): number {
    const { half } = SyncGrid
    return (column + half) * 2 * half + row + half
  }
}
