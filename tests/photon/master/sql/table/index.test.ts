import { describe, expect, test } from 'bun:test'

import { SqlError } from '../../../../../src/photon/master/sql/error/index.ts'
import { SqlTable } from '../../../../../src/photon/master/sql/table/index.ts'
import type { SqlValue } from '../../../../../src/photon/master/sql/value/index.ts'

/**
 * A game's name and its columns from C0 on
 */
type Row = {
  /**
   * Name of the game
   */
  readonly id: string

  /**
   * Columns from C0 on
   */
  readonly columns: readonly SqlValue[]
}

/**
 * Five games with C0 and C1 set to a null, whole numbers, a fraction and text
 */
const rows: readonly Row[] = [
  { id: 'a', columns: [null, null] },
  { id: 'b', columns: [10n, 'x'] },
  { id: 'c', columns: ['Map1', null] },
  { id: 'd', columns: [2.5, 'y'] },
  { id: 'e', columns: [-3n, 'abc'] },
]

/**
 * Filters with the ids SQLite returns for them, in order
 */
const matches: readonly (readonly [string, string])[] = [
  ['C0 = 10', 'b'],
  ['C0 > 10', 'c'],
  ['C0 < 20', 'bde'],
  ["C0 = 'Map1'", 'c'],
  ['C0 != 10', 'cde'],
  ['C0 <> 10', 'cde'],
  ['C0 == 10', 'b'],
  ['C0 >= 2.5 AND C0 <= 10', 'bd'],
  ['C0 BETWEEN 2 AND 10', 'bd'],
  ['C0 NOT BETWEEN 2 AND 10', 'ce'],
  ["C0 IN (10, 'Map1')", 'bc'],
  ["C0 NOT IN (10, 'Map1')", 'de'],
  ['C0 IS NULL', 'a'],
  ['C0 ISNULL', 'a'],
  ['C0 IS NOT NULL', 'bcde'],
  ['C0 NOT NULL', 'bcde'],
  ['C0 NOTNULL', 'bcde'],
  ['C0 IS 10', 'b'],
  ['C0 IS NOT 10', 'acde'],
  ["C0 LIKE 'map%'", 'c'],
  ["C0 LIKE 'M_p1'", 'c'],
  ["C0 NOT LIKE 'map%'", 'bde'],
  ["C1 LIKE '%b%'", 'e'],
  ["C1 LIKE 'a!%' ESCAPE '!'", ''],
  ["C0 GLOB 'Map*'", 'c'],
  ["C0 = 10 OR C0 = 2.5 AND C1 = 'x'", 'b'],
  ["(C0 = 10 OR C0 = 2.5) AND C1 = 'y'", 'd'],
  ['NOT C0 = 10', 'cde'],
  ['C0 + 1 = 11', 'b'],
  ['C0 * 2 = 5', 'd'],
  ['C0 - 1 = -4', 'e'],
  ['C0 / 4 = 2', 'b'],
  ['C0 / 0 IS NULL', 'abcde'],
  ['C0 % 3 = 1', 'b'],
  ['-C0 = 3', 'e'],
  ['+C0 = 10', 'b'],
  ['2 + 3 * 4 = 14', 'abcde'],
  ["C1 || '!' = 'x!'", 'b'],
  ['C0 = NULL', ''],
  ['C1 IS NULL', 'ac'],
  ["NOT C1 = 'x'", 'de'],
  ["C1 = 'x' OR C0 IS NULL", 'ab'],
  ['C0 IN (NULL, 10)', 'b'],
  ['C0 NOT IN (NULL, 10)', ''],
  ["COALESCE(C1, 'none') = 'none'", 'ac'],
  ["IFNULL(C1, 'x') = 'x'", 'abc'],
  ['NULLIF(C0, 10) IS NULL', 'ab'],
  ['ABS(C0) = 3', 'e'],
  ['LENGTH(C1) = 3', 'e'],
  ["LOWER(C0) = 'map1'", 'c'],
  ["UPPER(C1) = 'ABC'", 'e'],
  ["TRIM('  x ') = C1", 'b'],
  ['ROUND(C0) = 3', 'd'],
  ['ROUND(C0, 1) = 2.5', 'd'],
  ["INSTR(C1, 'bc') = 2", 'e'],
  ["TYPEOF(C0) = 'real'", 'd'],
  ["TYPEOF(C0) = 'integer'", 'be'],
  ["TYPEOF(C0) = 'text'", 'c'],
  ["TYPEOF(C0) = 'null'", 'a'],
  ['MIN(C0, 0) = -3', 'e'],
  ['MAX(C0, 5) = 10', 'b'],
  ['CASE WHEN C0 > 5 THEN 1 ELSE 0 END', 'bc'],
  ["CASE C1 WHEN 'x' THEN 1 WHEN 'y' THEN 1 END", 'bd'],
  ['CAST(C0 AS INTEGER) = 2', 'd'],
  ["CAST(C0 AS TEXT) = '10'", 'b'],
  ['CAST(C1 AS REAL) = 0', 'bde'],
  ['C0 IS NOT NULL ORDER BY C0 DESC', 'cbde'],
  ['C0 IS NOT NULL ORDER BY C0', 'edbc'],
  ['1 ORDER BY C1 DESC, C0', 'dbeac'],
  ['1 ORDER BY C0 ASC', 'aedbc'],
  ["C0 = '10'", ''],
  ["C0 < 'A'", 'bde'],
  ["'10' = 10", ''],
  ['C0 = 0x0A', 'b'],
  ['C0 = 1e1', 'b'],
  ['C0 = 10.0', 'b'],
  ['C0 & 2 = 2', 'bd'],
  ['C0 << 1 = 20', 'b'],
  ['C0 >> 1 = 5', 'b'],
  ['~C0 = 2', 'e'],
  ['C0 | 1 = 11', 'b'],
  ['"C0" = 10', 'b'],
  ['c0 = 10', 'b'],
  ['[C0] = 10', 'b'],
  ['C9 IS NULL', 'abcde'],
  ['0', ''],
  ['1', 'abcde'],
  ["'text'", ''],
  ['NULL', ''],
  ['C0 = TRUE', ''],
  ['"nope" = 1', ''],
]

/**
 * Six games added in the order d, b, e, a, c, f with C0, C1 and C2 set
 */
const lobby: readonly Row[] = [
  { id: 'd', columns: ['red', 5n, 'x'] },
  { id: 'b', columns: ['blue', 7n, 'Y'] },
  { id: 'e', columns: ['red', 1n, null] },
  { id: 'a', columns: ['blue', null, 'y'] },
  { id: 'c', columns: [null, 3n, 'x '] },
  { id: 'f', columns: ['RED', 2.5, 'z'] },
]

/**
 * What Photon adds to a filter for a random join at an offset of one
 */
const RANDOM = ' LIMIT 1 OFFSET 1'

/**
 * What Photon adds to a filter for a game list cut at a hundred
 */
const LISTED = ' LIMIT 100'

/**
 * Filters over the six games with what SQLite returns or says
 */
const clauses: readonly (readonly [string, string])[] = [
  ['1', 'abcdef'],
  ['C1 IS NOT NULL OR C1 IS NULL', 'dbeacf'],
  ["Id > 'b'", 'cdef'],
  ["Id IN ('d', 'a') AND C0 IS NOT NULL", 'ad'],
  ["Game.C0 = 'red'", 'de'],
  ["main.Game.C0 = 'red'", 'de'],
  ['1 GROUP BY C0', 'cfbd'],
  ['1 GROUP BY C0 COLLATE NOCASE', 'cbd'],
  ['1 GROUP BY 1', 'abcdef'],
  ['1 GROUP BY C0 HAVING count(*) > 1', 'bd'],
  ['1 GROUP BY C0 HAVING count(C1) = 1', 'cfb'],
  ['1 GROUP BY C0 HAVING sum(C1) >= 6', 'bd'],
  ['1 GROUP BY C0 HAVING total(C1) = 2.5', 'f'],
  ['1 GROUP BY C0 HAVING avg(C1) = 3', 'cd'],
  ['1 GROUP BY C0 COLLATE NOCASE HAVING min(C1) < 5', 'ce'],
  ['1 GROUP BY C0 COLLATE NOCASE HAVING max(C1) >= 5', 'bd'],
  ["1 GROUP BY C0 HAVING group_concat(Id) = 'd,e'", 'd'],
  ["1 GROUP BY C0 COLLATE NOCASE HAVING group_concat(C2, '|') = 'x|z'", 'd'],
  ['1 GROUP BY C0 HAVING count(DISTINCT C2) = 2', 'b'],
  [
    '1 GROUP BY C0 COLLATE NOCASE HAVING count(DISTINCT C2 COLLATE NOCASE) = 1',
    'cb',
  ],
  [
    '1 GROUP BY C0 COLLATE NOCASE HAVING count(*) FILTER (WHERE C1 > 2) = 2',
    'd',
  ],
  ['C1 NOT NULL ORDER BY C1 DESC', 'bdcfe'],
  ['1 ORDER BY C1', 'aefcdb'],
  ['1 ORDER BY C1 NULLS LAST', 'efcdba'],
  ['1 ORDER BY C1 DESC', 'bdcfea'],
  ['1 ORDER BY C1 DESC NULLS FIRST', 'abdcfe'],
  ['1 ORDER BY C0, Id', 'cfabde'],
  ['1 ORDER BY C0 COLLATE NOCASE, Id DESC', 'cbafed'],
  ['C2 NOT NULL ORDER BY C2 COLLATE RTRIM, Id', 'bcdaf'],
  ['1 ORDER BY 1 DESC', 'fedcba'],
  ['1 ORDER BY Id LIMIT 2', 'ab'],
  ['1 ORDER BY Id LIMIT 2 OFFSET 3', 'de'],
  ['1 ORDER BY Id LIMIT 3, 2', 'de'],
  ['1 ORDER BY Id LIMIT -1 OFFSET 4', 'ef'],
  ['1 LIMIT 0', ''],
  ['1 LIMIT 1 + 1', 'ab'],
  ["1 LIMIT '2'", 'ab'],
  ['1 LIMIT (SELECT count(*) FROM Game) - 4', 'ab'],
  ['C1 = (SELECT max(C1) FROM Game)', 'b'],
  ['C1 > (SELECT avg(C1) FROM Game)', 'db'],
  ["C1 = (SELECT min(C1) FROM Game WHERE C0 = 'red')", 'e'],
  ['C1 = (SELECT C1 FROM Game ORDER BY C1 DESC LIMIT 1 OFFSET 1)', 'd'],
  ['Id = (SELECT g.Id FROM Game AS g WHERE g.C1 = 1)', 'e'],
  ['C1 = (SELECT 5)', 'd'],
  ['(SELECT C1 FROM Game WHERE 0) IS NULL', 'abcdef'],
  [
    '(SELECT count(*) FROM Game WHERE 0) = 0 AND (SELECT sum(C1) FROM Game WHERE 0) IS NULL AND (SELECT total(C1) FROM Game WHERE 0) = 0.0',
    'abcdef',
  ],
  [
    "C0 = (SELECT DISTINCT C0 FROM Game WHERE C0 LIKE 'r%' ORDER BY C0 LIMIT 1 OFFSET 1)",
    'de',
  ],
  [
    'Id = (SELECT Id FROM Game GROUP BY C0 COLLATE NOCASE HAVING max(C1) = 5)',
    'd',
  ],
  [
    'EXISTS (SELECT 1 FROM Game g WHERE g.C0 = Game.C0 AND g.Id <> Game.Id)',
    'dbea',
  ],
  ['Id IN (SELECT Id FROM Game WHERE C1 < 3)', 'ef'],
  ['C0 IN (SELECT C0 FROM Game GROUP BY C0 HAVING count(*) > 1)', 'dbea'],
  ['C1 IN (VALUES (1), (7))', 'be'],
  [
    "Id IN (SELECT a.Id FROM Game a JOIN Game b ON a.C1 < b.C1 WHERE b.C0 = 'RED')",
    'e',
  ],
  [
    'Id IN (SELECT a.Id FROM Game a LEFT JOIN Game b ON b.C1 > a.C1 WHERE b.Id IS NULL)',
    'ab',
  ],
  ['C1 = 7 UNION SELECT Id FROM Game WHERE C1 = 1', 'be'],
  ['C1 = 7 UNION ALL SELECT Id FROM Game WHERE C1 >= 5', 'bdb'],
  ['C1 > 2 INTERSECT SELECT Id FROM Game WHERE C1 < 6', 'cdf'],
  ['1 EXCEPT SELECT Id FROM Game WHERE C1 IS NULL', 'bcdef'],
  [
    'C1 = 7 UNION SELECT Id FROM Game WHERE C1 = 1 ORDER BY 1 DESC LIMIT 1',
    'e',
  ],
  ['C1 = 7 UNION SELECT Id FROM Game ORDER BY Id DESC', 'fedcba'],
  ['C1 IS DISTINCT FROM 5', 'beacf'],
  ['C1 IS NOT DISTINCT FROM NULL', 'a'],
  ["C0 = 'red' COLLATE NOCASE", 'def'],
  ["C0 COLLATE NOCASE IN ('RED')", 'def'],
  ["C2 = 'x' COLLATE RTRIM", 'dc'],
  ['CAST(C1 AS UNSIGNED BIG INT) = 2', 'f'],
  ["CAST(C1 AS VARCHAR(10)) = '7'", 'b'],
  ['iif(C1 > 4, 1, 0)', 'db'],
  ["replace(C0, 'e', 'E') = 'rEd'", 'de'],
  ["ltrim(C2, 'x') = ' '", 'c'],
  ["rtrim(C2) = 'x'", 'dc'],
  ["trim(C2, 'x ') = ''", 'dc'],
  ["hex(C2) = '78'", 'd'],
  ["quote(C2) = '''z'''", 'f'],
  ['sign(C1) = 1', 'dbecf'],
  ['unicode(C2) = 120', 'dc'],
  ["substring(C0, 1, 1) = 'r'", 'de'],
  ["concat(C0, C2) = 'redx'", 'd'],
  ["concat_ws('-', C0, C2) = 'red'", 'e'],
  ['likely(C1 = 1)', 'e'],
  ['C1 = ?', ''],
  ["C0 = 'red'; DROP TABLE Game", 'de'],
  ["C0 = 'red';", 'de'],
  [`C0 = 'red'; DROP TABLE Game${LISTED}`, 'de'],
  [`C0 = 'red' -- newest first${LISTED}`, 'de'],
  [`C0 = 'red' /* both */ ORDER BY C1${LISTED}`, 'ed'],
  [`C0 = 'red'${RANDOM}`, 'e'],
  [`C0 = 'red' ORDER BY C1${RANDOM}`, 'd'],
  [`C0 = 'red' LIMIT 5${RANDOM}`, 'near "LIMIT": syntax error'],
  [`C0 = 'red' LIMIT 5${LISTED}`, 'near "LIMIT": syntax error'],
  [LISTED, 'near "LIMIT": syntax error'],
  ['1 LIMIT 1.5', 'datatype mismatch'],
  ['1 LIMIT NULL', 'datatype mismatch'],
  ['1 LIMIT C0', 'no such column: C0'],
  [
    '1 ORDER BY 2',
    '1st ORDER BY term out of range - should be between 1 and 1',
  ],
  [
    '1 GROUP BY 2',
    '1st GROUP BY term out of range - should be between 1 and 1',
  ],
  ['1 GROUP C0', 'near "C0": syntax error'],
  ['1 ORDER BY C0 NULLS', 'incomplete input'],
  ['1 ORDER BY C0 NULLS MIDDLE', 'near "MIDDLE": syntax error'],
  ['1 ORDER BY C0 COLLATE nope', 'no such collation sequence: nope'],
  ['count(*) > 1', 'misuse of aggregate function count()'],
  [
    '1 GROUP BY C0 HAVING sum(count(*)) > 1',
    'misuse of aggregate function count()',
  ],
  ['sum(C1) > 1 GROUP BY C0', 'misuse of aggregate: sum()'],
  ['1 ORDER BY count(*)', 'misuse of aggregate: count()'],
  ['1 HAVING count(*) > 0', 'HAVING clause on a non-aggregate query'],
  [
    '1 GROUP BY count(*)',
    'aggregate functions are not allowed in the GROUP BY clause',
  ],
  [
    '1 GROUP BY C0 HAVING count(DISTINCT C1, C2) > 1',
    'wrong number of arguments to function count()',
  ],
  [
    '1 GROUP BY C0 HAVING sum() > 1',
    'wrong number of arguments to function sum()',
  ],
  ["1 GROUP BY 'all' HAVING sum(9223372036854775807) > 0", 'integer overflow'],
  ["C0 LIKE 'r' ESCAPE 'ab'", 'ESCAPE expression must be a single character'],
  ["C0 REGEXP 'r'", 'no such function: REGEXP'],
  ['x.C0 = 1', 'no such column: x.C0'],
  [
    'EXISTS (SELECT 1 FROM Game a, Game b WHERE C0 = 1)',
    'ambiguous column name: C0',
  ],
  ['C0 IN (SELECT name FROM Players)', 'no such table: Players'],
  ['(SELECT *) = 1', 'no tables specified'],
  ['(SELECT Id, C0 FROM Game) = 1', 'row value misused'],
  ['C0 IN (SELECT * FROM Game)', 'sub-select returns 11 columns - expected 1'],
  [
    'C1 IN (VALUES (1), (2, 3))',
    'all VALUES must have the same number of terms',
  ],
  [
    'C1 = 7 UNION SELECT Id, C0 FROM Game',
    'SELECTs to the left and right of UNION do not have the same number of result columns',
  ],
  [
    'C1 = 7 ORDER BY Id UNION SELECT Id FROM Game',
    'ORDER BY clause should come after UNION not before',
  ],
  [
    'C1 = 7 LIMIT 1 UNION ALL SELECT Id FROM Game',
    'LIMIT clause should come after UNION ALL not before',
  ],
  [
    'C1 = 7 UNION SELECT Id FROM Game ORDER BY C1',
    '1st ORDER BY term does not match any column in the result set',
  ],
  ['nope = 1 AND', 'incomplete input'],
  ['nope = 1 AND )', 'near ")": syntax error'],
  ['C0 = 1; nope #', ''],
  ["'c' <= Id", 'cdef'],
  ["Id BETWEEN 'b' AND 'd' AND C1 > 0", 'bcd'],
  [
    'EXISTS (SELECT 1 FROM Game a, Game b WHERE a.C1 + b.C1 = 12 AND a.Id = Game.Id)',
    'bd',
  ],
  [
    'Id IN (SELECT a.Id FROM Game a CROSS JOIN Game b WHERE a.C1 = b.C1 + 2)',
    'bcd',
  ],
  ['Id IN (SELECT Id FROM main.Game WHERE C1 = 1)', 'e'],
  ['C1 = (SELECT C1 AS score FROM Game ORDER BY score DESC LIMIT 1)', 'b'],
  ["C1 = 7 UNION VALUES ('q')", 'bq'],
  ["1 GROUP BY C0 HAVING string_agg(Id, '+') = 'b+a'", 'b'],
  [
    "1 GROUP BY C0 COLLATE NOCASE HAVING group_concat(DISTINCT C0) = 'red,RED'",
    'd',
  ],
  ['1 GROUP BY C0 HAVING sum(C2) = 0', 'cfbd'],
  ["like('R%', C0)", 'def'],
  ["glob('r*', C0)", 'de'],
  ['Id IN (SELECT Id FROM other.Game)', 'no such table: other.Game'],
  ['C0 IN (SELECT nope.* FROM Game)', 'no such table: nope'],
  ['temp.Game.C0 = 1', 'no such column: temp.Game.C0'],
  ["C0 MATCH 'r'", 'unable to use function MATCH in the requested context'],
  [
    'abs(C1) FILTER (WHERE 1) = 1',
    'FILTER may not be used with non-aggregate abs()',
  ],
  ['abs(*) = 1', 'wrong number of arguments to function abs()'],
  [
    '1 GROUP BY C0 HAVING sum(*) > 1',
    'wrong number of arguments to function sum()',
  ],
  [
    'C1 = 7 UNION SELECT Id FROM Game ORDER BY 3',
    '1st ORDER BY term out of range - should be between 1 and 1',
  ],
]

/**
 * Filters with nested tables, CTEs, windows and row values, over the six games
 */
const advanced: readonly (readonly [string, string])[] = [
  ['C1 = (SELECT x FROM (SELECT C1 AS x FROM Game))', 'd'],
  ['C1 = (WITH t AS (SELECT 1 AS x) SELECT x FROM t)', 'e'],
  [
    'C1 IN (WITH RECURSIVE odd(x) AS (VALUES (1) UNION ALL SELECT x + 2 FROM odd WHERE x < 7) SELECT x FROM odd) ORDER BY Id',
    'bcde',
  ],
  [
    'Id IN (SELECT Id FROM (SELECT Id, row_number() OVER (ORDER BY C1 DESC) AS place FROM Game) WHERE place <= 2) ORDER BY Id',
    'bd',
  ],
  [
    '1 GROUP BY C0 HAVING count(*) OVER () > 1',
    'misuse of window function count()',
  ],
  [
    'Id IN (SELECT Id FROM Game NATURAL JOIN (SELECT Id FROM Game WHERE C1 > 4)) ORDER BY Id',
    'bd',
  ],
  ["(C0, C1) = ('red', 5)", 'd'],
  ["C0 = CAST(x'726564' AS TEXT) ORDER BY Id", 'de'],
  ["1 GROUP BY C0 HAVING group_concat(Id ORDER BY Id) = 'a,b'", 'b'],
  ['rowid = 1', 'd'],
  ["printf('%d', C1) = '5'", 'd'],
  ["Id IN (SELECT 'd' FROM sqlite_master WHERE name = 'Game')", 'd'],
  ['C0 IN Game', 'sub-select returns 11 columns - expected 1'],
]

/**
 * Filters SQLite refuses, with its message
 */
const refusals: readonly (readonly [string, string])[] = [
  ['C10 = 1', 'no such column: C10'],
  ['', 'incomplete input'],
  ['C0 >', 'incomplete input'],
  ['GRTF', 'no such column: GRTF'],
  ['C0 > 0 JOIN', 'near "JOIN": syntax error'],
  ['foo(1)', 'no such function: foo'],
  ['abs()', 'wrong number of arguments to function abs()'],
  ['abs(1, 2)', 'wrong number of arguments to function abs()'],
  ['C0 = #', 'unrecognized token: "#"'],
  ["C0 = 'abc", 'unrecognized token: "\'abc"'],
  ['1e', 'unrecognized token: "1e"'],
  ['(C0 = 1', 'incomplete input'],
  ['C0 = 10 ORDER', 'incomplete input'],
  ['C0 = 10 ORDER BY', 'incomplete input'],
  ['C0 IN (', 'incomplete input'],
  ['C0 BETWEEN 1', 'incomplete input'],
  ['CASE WHEN 1 THEN 1', 'incomplete input'],
  ['SELECT 1', 'near "SELECT": syntax error'],
  ['C0 LIKE', 'incomplete input'],
  [`C0 >${LISTED}`, 'near "LIMIT": syntax error'],
]

/**
 * A table that holds some games
 * @param games what goes in, in order
 */
const table = (games: readonly Row[]): SqlTable => {
  const made = new SqlTable(10, 8)
  for (const game of games) {
    made.insert(game.id, [...game.columns, ...empty(10 - game.columns.length)])
  }

  return made
}

/**
 * Some columns nobody set
 * @param count how many
 */
const empty = (count: number): null[] =>
  Array.from<null>({ length: count }).fill(null)

/**
 * What a table yields for a filter as one text, or SQLite's message
 * @param games where the games are
 * @param filter text of the filter
 */
const answer = (games: SqlTable, filter: string): string => {
  try {
    return games.find(filter).join('')
  } catch (cause) {
    if (cause instanceof SqlError) return cause.message

    throw cause
  }
}

/**
 * What a filter yields over some games as one text, or SQLite's message
 * @param filter text of the filter
 * @param games the games it runs over
 */
const outcome = (filter: string, games: readonly Row[]): string =>
  answer(table(games), filter)

/**
 * Each filter of a table next to what it gives
 * @param table filters and what's expected of them
 * @param games the games they run over
 */
const run = (
  table: readonly (readonly [string, string])[],
  games: readonly Row[],
): string[][] =>
  table.map<string[]>(([filter]: readonly [string, string]): string[] => [
    filter,
    outcome(filter, games),
  ])

/**
 * A table as plain arrays
 * @param table filters and what's expected of them
 */
const plain = (table: readonly (readonly [string, string])[]): string[][] =>
  table.map<string[]>((pair: readonly [string, string]): string[] => [...pair])

describe('SQL lobby filter', (): void => {
  test('selects the games SQLite selects', (): void => {
    expect<string[][]>(run(matches, rows)).toEqual(plain(matches))
  })

  test('refuses what SQLite refuses with the same message', (): void => {
    expect<string[][]>(run(refusals, rows)).toEqual(plain(refusals))
  })

  test('groups, sorts, cuts and nests the way SQLite does', (): void => {
    expect<string[][]>(run(clauses, lobby)).toEqual(plain(clauses))
  })

  test('runs subqueries in FROM, CTEs, window functions and row values', (): void => {
    expect<string[][]>(run(advanced, lobby)).toEqual(plain(advanced))
  })

  test('runs the first statement alone and leaves the rest untouched', (): void => {
    const games = table(lobby)

    expect<string[]>([
      games.find('1; DROP TABLE Game').join(''),
      games.find('1; DELETE FROM Game').join(''),
      games.find("1; ATTACH DATABASE ':memory:' AS other").join(''),
      games.find('1; PRAGMA query_only=0').join(''),
      games.find('(SELECT count(*) FROM pragma_database_list) = 1').join(''),
    ]).toEqual(['abcdef', 'abcdef', 'abcdef', 'abcdef', 'abcdef'])
  })

  test('refuses a filter that writes or loads code, and still takes games after', (): void => {
    const games = table(lobby)

    /**
     * What SQLite calls a refusal, with what it says
     * @param filter text of the filter
     */
    const refused = (filter: string): string[] => {
      try {
        return games.find(filter).map<string>(String)
      } catch (cause) {
        if (cause instanceof SqlError) return [cause.stock, cause.message]

        throw cause
      }
    }

    const written = refused('(SELECT count(*) FROM pragma_optimize(65538)) = 0')
    const loaded = refused("load_extension('nope') IS NULL")
    const mismatch = refused("1 LIMIT 'x'")
    games.insert('g', ['green', ...empty(9)])

    expect<unknown[]>([
      written,
      loaded,
      mismatch,
      games.find(
        "EXISTS (SELECT 1 FROM sqlite_master WHERE name LIKE 'sqlite_stat%')",
      ),
      games.find("C0 = 'green'"),
    ]).toEqual([
      [
        'attempt to write a readonly database',
        'attempt to write a readonly database',
      ],
      ['SQL logic error', 'not authorized'],
      ['datatype mismatch', 'datatype mismatch'],
      [],
      ['g'],
    ])
  })

  test('keeps values as Photon binds them through updates and removals', (): void => {
    const games = new SqlTable(10, 2)
    games.insert('a', [2, 1n, 'two', Uint8Array.of(1, 2), ...empty(6)])
    games.insert('b', [0.5, 3n, null, null, ...empty(6)])

    const stored = games.find(
      "typeof(C0) = 'real' AND C0 / 4 = 0.5 AND typeof(C1) = 'integer' AND typeof(C2) = 'text' AND C3 = x'0102'",
    )
    const mixed = games.find("0 UNION ALL VALUES (5), (2.5), (NULL), (x'00')")

    games.update('a', [7n, ...empty(9)])
    games.update('missing', [7n, ...empty(9)])
    games.delete('b')
    const turns = ['C0 = 7', 'C0 = 0.5', 'C1 IS NULL', 'C0 = 7'].map<string>(
      (filter: string): string => games.find(filter).join(''),
    )
    const overflow = [1, 2].map<string>((): string =>
      answer(games, 'abs(-9223372036854775807 - 1) > C0'),
    )

    expect<unknown[]>([stored, mixed, turns, overflow]).toEqual([
      ['a'],
      [5n, 2.5, null, Uint8Array.of(0)],
      ['a', '', 'a', 'a'],
      ['integer overflow', 'integer overflow'],
    ])
  })
})
