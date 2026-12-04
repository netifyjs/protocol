import { describe, expect, test } from 'bun:test'

import { SqlError } from '../../../../../src/photon/master/sql/error/index.ts'
import { SqlRemote } from '../../../../../src/photon/master/sql/remote/index.ts'
import type { SqlValue } from '../../../../../src/photon/master/sql/value/index.ts'

/**
 * Longest a filter may run in these tests, in ms
 */
const BUDGET = 300

/**
 * A filter that counts for ever
 */
const ENDLESS =
  '(WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT count(*) FROM n)'

/**
 * A game's columns with C0 and C1 set
 * @param first what C0 holds
 * @param second what C1 holds
 */
const columns = (first: SqlValue, second: SqlValue): SqlValue[] => [
  first,
  second,
  ...Array.from<null>({ length: 8 }).fill(null),
]

/**
 * What a filter yields, or what SQLite calls and says about its refusal
 * @param games where the games are
 * @param filter text of the filter
 */
const answer = (games: SqlRemote, filter: string): unknown[] => {
  try {
    return games.find(filter)
  } catch (cause) {
    if (cause instanceof SqlError) return [cause.stock, cause.message]

    throw cause
  }
}

describe('SQL lobby filters with a time budget', (): void => {
  test('cuts off a filter that never ends and keeps the games in order', (): void => {
    const games = new SqlRemote(10, 8, BUDGET)
    games.insert('d', columns('red', 2))
    games.insert('b', columns('blue', 7n))
    games.insert('gone', columns('red', 1n))
    games.insert('a', columns('red', Uint8Array.of(1)))
    games.update('b', columns('green', 7n))
    games.update('missing', columns('green', 1n))
    games.delete('gone')

    const before = [
      answer(games, 'C1 IS NOT NULL OR C1 IS NULL'),
      answer(games, "typeof(C1) = 'real' OR C1 = x'01'"),
      answer(games, 'C0 >'),
    ]
    const started = performance.now()
    const cut = answer(games, ENDLESS)
    const took = performance.now() - started

    games.insert('e', columns('green', 3n))
    const after = [
      answer(games, 'C1 IS NOT NULL OR C1 IS NULL'),
      answer(games, "C0 = 'green' ORDER BY C1"),
      answer(games, ENDLESS),
      answer(games, "typeof(C1) = 'real' OR C1 = x'01'"),
    ]
    games.close()

    expect<unknown[]>([
      before,
      cut,
      took >= BUDGET && took < BUDGET + 250,
      after,
    ]).toEqual([
      [
        ['d', 'b', 'a'],
        ['d', 'a'],
        ['SQL logic error', 'incomplete input'],
      ],
      ['interrupted', 'interrupted'],
      true,
      [
        ['d', 'b', 'a', 'e'],
        ['e', 'b'],
        ['interrupted', 'interrupted'],
        ['d', 'a'],
      ],
    ])
  })
})
