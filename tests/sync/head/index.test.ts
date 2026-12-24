import { expect, test } from 'bun:test'

import { BrowserBinaryReader } from '../../../src/browser/binary/codec/reader/index.ts'
import { HeadReader } from '../../../src/sync/head/index.ts'
import { SyncOperation } from '../../../src/sync/operation/index.ts'
import { FrameStamp } from '../../../src/sync/stamp/index.ts'
import { SyncArena } from '../../../src/sync/world/arena/index.ts'
import { SyncFrame } from '../../../src/sync/world/frame/index.ts'

const operations = Object.values(SyncOperation)
const random = (size: number): number => Math.floor(Math.random() * size)

test('reads back every entity in any order', () => {
  const fields = new SyncArena()
  fields.start(0)
  for (let index = 0; index < 41; index++) fields.uint8(index)

  const frame = new SyncFrame()
  const reader = new BrowserBinaryReader('big')
  const head = new HeadReader()

  for (let round = 0; round < 300; round++) {
    const largest = 2 ** (3 + random(42))
    const wanted = Array.from({ length: 1 + random(40) }, () => ({
      id: 1 + random(largest),
      operation: operations[random(4)] ?? SyncOperation.update,
      mask: random(3) === 0 ? 1 + random(2 ** 32 - 1) : 3,
      size: random(40),
    }))
    if (random(2) === 0) wanted.sort((left, right) => left.id - right.id)

    frame.open()
    for (const { id, operation, mask, size } of wanted) {
      const before = frame.filled
      if (operation === SyncOperation.update) {
        frame.update(id, mask, fields, 0, size + 1)
      } else if (operation === SyncOperation.enter) {
        frame.enter(id, fields, 0, size)
      } else frame.leave(id, operation)

      expect(frame.filled - before).toBeLessThanOrEqual(
        SyncFrame.overhead + size,
      )
    }

    const bytes = frame.copy().subarray(FrameStamp.most)
    reader.begin(bytes, 0, bytes.length)
    head.start()
    for (const { id, operation, mask, size } of wanted) {
      head.read(reader)
      expect(head.id).toBe(id)
      expect(head.operation).toBe(operation)
      if (operation === SyncOperation.update) expect(head.mask).toBe(mask)
      if (
        operation === SyncOperation.update ||
        operation === SyncOperation.enter
      ) {
        const first = operation === SyncOperation.update ? 1 : 0
        expect(reader.bytes(size)).toEqual(
          fields.copy().subarray(first, first + size),
        )
      }
    }

    expect(reader.remaining).toBe(0)
    reader.reset()
  }
})

test('refuses to stand still or leave the number line', () => {
  const reader = new BrowserBinaryReader('big')
  const far = Uint8Array.of(0xfe, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x0f)
  for (const bytes of [
    Uint8Array.of(0),
    Uint8Array.of(2, 0),
    Uint8Array.from([...far, ...far, ...far]),
  ]) {
    const head = new HeadReader()
    reader.begin(bytes, 0, bytes.length)
    expect(() => {
      while (reader.remaining > 0) head.read(reader)
    }).toThrow('Entity record is invalid')
    reader.reset()
  }
})

test('spends one byte on each neighbour that changed the same way', () => {
  const fields = new SyncArena()
  fields.start(0)
  fields.uint8(0)
  fields.uint32(7)

  const frame = new SyncFrame()
  frame.open()
  for (let id = 1_000_000; id < 1_006_000; id += 60) {
    frame.update(id, 0b110, fields, 0, 5)
  }

  expect(frame.filled).toBe(100 * 5 + 4)
})
