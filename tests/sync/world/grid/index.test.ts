import { expect, test } from 'bun:test'

import { Entity, Field } from '../../../../src/index.ts'
import { EntityKind } from '../../../../src/sync/kind/index.ts'
import { WorldEntry } from '../../../../src/sync/world/entry/index.ts'
import { SyncGrid } from '../../../../src/sync/world/grid/index.ts'

/**
 * Something with a place on the map
 * @class
 */
class Rock extends Entity.of({
  x: Field.float64(),
  y: Field.float64(),
}) {}

/**
 * Where a rock stands
 */
type Spot = {
  /**
   * The rock
   */
  readonly entry: WorldEntry

  /**
   * First axis
   */
  readonly x: number

  /**
   * Second axis
   */
  readonly y: number
}

/**
 * Rocks at the given places
 * @param places where each one stands
 */
function rocks(places: readonly (readonly [number, number])[]): Spot[] {
  const kind = new EntityKind(1, Rock)
  return places.map(([x, y], index): Spot => ({
    entry: new WorldEntry(new Rock({ x, y }), kind, index + 1),
    x,
    y,
  }))
}

test('A scan finds what a plain distance check finds', () => {
  const far = 2 ** 25 * 10 + 500
  const start = rocks([
    [far, 0],
    [-far, -far],
    ...Array.from({ length: 400 }, (_, index): [number, number] => [
      ((index * 37) % 211) - 100,
      ((index * 53) % 199) - 100,
    ]),
  ])
  const grid = new SyncGrid(10)

  for (const drift of [0, 3, 14]) {
    const spots = start.map(({ entry, x, y }): Spot => ({
      entry,
      x: x + drift,
      y: y - drift,
    }))

    for (const { entry, x, y } of spots) grid.place(entry, { x, y })

    for (const { x, y } of spots.slice(0, 40)) {
      const away = (spot: Spot): number => (spot.x - x) ** 2 + (spot.y - y) ** 2
      grid.scan({ x, y }, 20, 26)

      expect(new Set<WorldEntry>(grid.near)).toEqual(
        new Set<WorldEntry>(
          spots.filter((spot) => away(spot) <= 400).map((spot) => spot.entry),
        ),
      )
      expect(grid.near.length + grid.fringe.length).toBe(
        spots.filter((spot) => away(spot) <= 676).length,
      )
    }
  }
})

test('A position off the map is refused after a good one', () => {
  const [rock] = rocks([[-(2 ** 40), 0]])
  if (rock === undefined) throw new Error('Rock is missing')

  const grid = new SyncGrid(10)
  grid.place(rock.entry, { x: -(2 ** 40), y: 0 })
  for (const x of [Number.NaN, Number.NEGATIVE_INFINITY]) {
    expect(() => {
      grid.place(rock.entry, { x, y: 0 })
    }).toThrow('Position is invalid')
  }
})
