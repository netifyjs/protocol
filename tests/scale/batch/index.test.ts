import { expect, test } from 'bun:test'

import { Batch } from '../../../src/scale/batch/index.ts'

/**
 * Every entry of a batch as id and text
 * @param bytes the batch as it crosses the link
 */
const entries = (bytes: Uint8Array): [number, string][] => {
  const found: [number, string][] = []
  Batch.read(
    bytes,
    0,
    (id: number, part: Uint8Array, start: number, size: number): void => {
      found.push([
        id,
        new TextDecoder().decode(part.subarray(start, start + size)),
      ])
    },
  )

  return found
}

test('joins writes in a row for one session and keeps sessions in order', (): void => {
  const encoder = new TextEncoder()
  const batch = Batch.of(4)

  const text = encoder.encode('xxabcdefgxx')

  batch.add(7, text, 2, 2)
  expect<number>(batch.cost(7, 3)).toBe(3)
  batch.add(7, text, 4, 3)
  batch.add(9, text, 7, 1)
  batch.add(7, text, 8, 1)

  const taken = batch.take()
  expect<[number, string][]>(entries(taken.bytes)).toEqual([
    [7, 'abcde'],
    [9, 'f'],
    [7, 'g'],
  ])
  expect<readonly number[]>(taken.ids).toEqual([7, 9])
  expect<number>(batch.size).toBe(0)
  expect<[number, string][]>(
    entries(Batch.one(3, encoder.encode('a solo'), 2, 4)),
  ).toEqual([[3, 'solo']])
  expect((): void => {
    Batch.read(taken.bytes.subarray(0, 12), 0, (): void => undefined)
  }).toThrow('Batch is cut short')
})
