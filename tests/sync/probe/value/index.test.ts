import { expect, test } from 'bun:test'

import { ValueText } from '../../../../src/sync/probe/value/index.ts'

test('shows any value as short text', () => {
  const loop: Record<string, unknown> = { a: 1 }
  loop['self'] = loop
  const twice = { x: 1 }
  const values: readonly (readonly [unknown, string])[] = [
    [undefined, 'none'],
    [null, 'null'],
    ['hi', 'hi'],
    [5n, '"5"'],
    [Number.NaN, 'NaN'],
    [Symbol('door'), 'Symbol(door)'],
    [(): void => undefined, 'function'],
    [{ toJSON: (): undefined => undefined }, '{"toJSON":function}'],
    [new Date(0), '"1970-01-01T00:00:00.000Z"'],
    [new Date(Number.NaN), 'invalid date'],
    [Buffer.alloc(5_000_000), '"5000000 bytes"'],
    [new Map([['a', [1, new Set([2n])]]]), '{"a":[1,["2"]]}'],
    [loop, '{"a":1,"self":circular}'],
    [[twice, twice], '[{"x":1},{"x":1}]'],
  ]
  for (const [value, text] of values) expect(ValueText.of(value)).toBe(text)

  const long = ValueText.of(Array.from({ length: 1_000_000 }, () => 'word'))
  expect(long).toHaveLength(201)
  expect(long.startsWith('["word","word"')).toBe(true)
  expect(ValueText.of('a'.repeat(500))).toHaveLength(201)
})
