import { expect, test } from 'bun:test'

import { DateField } from '../../../../src/field/date/index.ts'
import { IsoDate } from '../../../../src/field/date/iso/index.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

test('writes and reads the same timestamps as the built in Date', (): void => {
  const target = new Uint8Array(32)
  const edges = [
    '0000-01-01T00:00:00.000Z',
    '0000-02-29T12:00:00.001Z',
    '1900-02-28T23:59:59.999Z',
    '1969-12-31T23:59:59.999Z',
    '1970-01-01T00:00:00.000Z',
    '2000-02-29T00:00:00.000Z',
    '2024-12-31T23:59:59.999Z',
    '9999-12-31T23:59:59.999Z',
  ].map((text: string): number => Date.parse(text))
  const spread = Array.from(
    { length: 5000 },
    (_, index: number): number => -62_167_219_200_000 + index * 63_113_890_123,
  )
  for (const ms of [...edges, ...spread]) {
    const date = new Date(ms)
    const end = IsoDate.write(target, 3, date)
    expect<string>(decoder.decode(target.subarray(3, end))).toBe(
      date.toISOString(),
    )
    expect<number>(IsoDate.read(target, 3)).toBe(ms)
  }

  const late = new Date(DateField.maxEpochMs)
  const end = IsoDate.write(target, 0, late)
  expect<string>(decoder.decode(target.subarray(0, end))).toBe(
    late.toISOString(),
  )
})

test.each<string>([
  '2023-02-29T00:00:00.000Z',
  '1900-02-29T00:00:00.000Z',
  '2024-04-31T00:00:00.000Z',
  '2024-13-01T00:00:00.000Z',
  '2024-00-01T00:00:00.000Z',
  '2024-01-00T00:00:00.000Z',
  '2024-01-01T24:00:00.000Z',
  '2024-01-01T00:60:00.000Z',
  '2024-01-01T00:00:60.000Z',
  '2024-01-01 00:00:00.000Z',
  '2024-01-01T00:00:00.0x0Z',
  '2024-01-01T00:00:00.000+',
])('refuses %s', (text: string): void => {
  expect<number>(IsoDate.read(encoder.encode(text), 0)).toBeNaN()
  expect<Date | null>(DateField.parseIso(text)).toBeNull()
})
