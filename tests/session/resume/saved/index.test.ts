import { expect, test } from 'bun:test'

import { ResumeLog } from '../../../../src/session/resume/log/index.ts'
import { FrameRecord } from '../../../../src/session/resume/record/frame/index.ts'
import {
  RecordCodec,
  SessionRecord,
} from '../../../../src/session/resume/record/index.ts'
import { LaneRecord } from '../../../../src/session/resume/record/lane/index.ts'
import { SavedLog } from '../../../../src/session/resume/saved/index.ts'

const lane = { lane: 0, sent: 2, acked: 1, dropped: 0, received: 4, ahead: [6] }

const record = (
  lanes: readonly LaneRecord[],
  numbers: readonly number[],
): SessionRecord =>
  SessionRecord.of({
    framing: 'binary',
    version: null,
    features: [],
    turn: 0,
    views: 0,
    call: 0,
    data: '{}',
    lanes,
    frames: numbers.map((number: number): FrameRecord =>
      FrameRecord.of({ lane: 0, number, text: false, body: new Uint8Array(3) }),
    ),
  })

const load = (saved: SessionRecord): SavedLog => {
  const log = new SavedLog(ResumeLog.limits({}))
  log.load(saved)
  return log
}

test('reads back what it wrote and refuses anything damaged', () => {
  const codec = new RecordCodec()
  const saved = record([LaneRecord.of(lane)], [2])
  const bytes = codec.encode(saved)
  const loaded = codec.decode(bytes)
  if (loaded === null) throw new Error('Session is missing')

  expect(load(loaded).laneRecords()).toEqual([LaneRecord.of(lane)])
  expect(codec.decode(Uint8Array.of(99, 1, 2))).toBe(null)
  expect(() => codec.decode(new Uint8Array(0))).toThrow()
  expect(() => codec.decode(bytes.subarray(0, -1))).toThrow()
  expect(() => codec.decode(Uint8Array.of(...bytes, 0))).toThrow(
    'Session is too long',
  )

  expect(() =>
    load(record([LaneRecord.of({ ...lane, acked: 3 })], [])),
  ).toThrow('Lane is ahead of itself')
  expect(() => load(record([LaneRecord.of(lane)], [3]))).toThrow(
    'Packet was never sent',
  )
})
