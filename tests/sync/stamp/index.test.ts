import { expect, test } from 'bun:test'

import { BrowserBinaryReader } from '../../../src/browser/binary/codec/reader/index.ts'
import { SeenFrames } from '../../../src/client/entities/frames/index.ts'
import { FrameStamp } from '../../../src/sync/stamp/index.ts'
import { SyncArena } from '../../../src/sync/world/arena/index.ts'

const random = (size: number): number => Math.floor(Math.random() * size)

const pack = (stamp: FrameStamp, base: FrameStamp | null): Uint8Array => {
  const writer = new SyncArena()
  writer.start(0)
  stamp.write(writer, base)
  return writer.copy()
}

const unpack = (bytes: Uint8Array, frames: SeenFrames): FrameStamp | null => {
  const reader = new BrowserBinaryReader('big')
  reader.begin(bytes, 0, bytes.length)
  const stamp = frames.read(reader)
  if (stamp !== null) expect(reader.remaining).toBe(0)

  return stamp
}

test('reads the right numbers from frames that are lost, late or repeated', () => {
  const frames = new SeenFrames()
  const flying: { stamp: FrameStamp; bytes: Uint8Array }[] = []
  let base: FrameStamp | null = null
  let epoch = 1
  let tick = 1
  let time = 0
  let turn = 0
  let applied = 0

  for (let frame = 65_000; frame < 75_000; frame++) {
    if (random(1000) === 0) {
      epoch += 1
      base = null
    }

    const steps = random(4) === 0 ? random(4) : 1
    tick += steps
    time += steps * 50 + random(5)
    turn += random(3)

    const stamp = FrameStamp.of({
      epoch,
      tick,
      time,
      turn,
      frame,
      behind: random(3) === 0 ? random(9) : 0,
    })

    const bytes = pack(stamp, base)
    expect(bytes.length).toBeLessThanOrEqual(FrameStamp.most)
    flying.push({ stamp, bytes })
    if (random(20) === 0) flying.push({ stamp, bytes })

    while (flying.length > random(12)) {
      const [landed] = flying.splice(random(flying.length), 1)
      if (landed === undefined || random(5) === 0) continue

      const seen = unpack(landed.bytes, frames)
      if (seen === null) continue

      expect(seen).toEqual(landed.stamp)
      applied += 1
      if (seen.epoch < epoch) continue
      if (base === null) frames.clear()

      frames.add(seen)
      if (seen.frame > (base?.frame ?? 0)) base = seen
    }
  }

  expect(applied).toBeGreaterThan(5000)
})

test('takes a few bytes once the client has a frame', () => {
  const at = (tick: number, frame: number, turn: number): FrameStamp =>
    FrameStamp.of({
      epoch: 1,
      tick,
      time: tick * 50 + (tick % 3),
      turn,
      frame,
      behind: frame === 0 ? 0 : 3,
    })

  const frames = new SeenFrames()
  const lost = pack(at(72_004, 70_004, 9_004), at(72_000, 70_000, 9_000))
  expect(lost.length).toBe(5)
  expect(unpack(lost, frames)).toBeNull()

  const first = unpack(pack(at(72_000, 70_000, 9_000), null), frames)
  if (first !== null) frames.add(first)
  expect(unpack(lost, frames)).toEqual(at(72_004, 70_004, 9_004))

  const whole = unpack(pack(at(72_000, 0, 9_000), null), frames)
  if (whole !== null) frames.follow(whole)

  const next = pack(at(72_001, 0, 9_000), at(72_000, 0, 9_000))
  expect(next.length).toBe(2)
  expect(unpack(next, frames)).toEqual(at(72_001, 0, 9_000))
})

test('refuses an input number past the largest whole one', () => {
  const frames = new SeenFrames()
  const values = { epoch: 1, tick: 1, time: 50, frame: 0, behind: 0 }
  frames.follow(FrameStamp.of({ ...values, turn: Number.MAX_SAFE_INTEGER }))
  const bytes = pack(
    FrameStamp.of({ ...values, tick: 2, turn: 1 }),
    FrameStamp.of({ ...values, turn: 0 }),
  )
  expect((): unknown => unpack(bytes, frames)).toThrow('stamp is invalid')
})
