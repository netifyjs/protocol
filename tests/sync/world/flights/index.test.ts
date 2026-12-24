import { expect, test } from 'bun:test'

import { FrameStamp } from '../../../../src/sync/stamp/index.ts'
import {
  SyncFlights,
  type SyncFlight,
} from '../../../../src/sync/world/flights/index.ts'

const open = (): { flights: SyncFlights; landed: number[]; lost: number[] } => {
  const landed: number[] = []
  const lost: number[] = []
  const flights = new SyncFlights(
    (flight: SyncFlight): void => void landed.push(flight.stamp.frame),
    (flight: SyncFlight): void => void lost.push(flight.stamp.frame),
  )
  return { flights, landed, lost }
}

const fly = (frame: number, at: number, reliable = false): SyncFlight => ({
  stamp: FrameStamp.of({
    epoch: 1,
    tick: frame,
    time: at,
    turn: 0,
    frame,
    behind: 0,
  }),
  at,
  reliable,
  sights: [],
  before: [],
  leaves: [],
})

test('only counts what a client can really have', () => {
  const { flights, landed, lost } = open()
  for (let frame = 1; frame <= 300; frame++) flights.add(fly(frame, 0))

  flights.confirm(2 ** 32 + 2, Uint8Array.of(1))
  expect([landed, lost]).toEqual([[], []])

  flights.confirm(300, Uint8Array.of(1))
  expect(landed).toEqual([299, 300])
  expect(lost).toHaveLength(297)
})

test('gives up on reliable frames nobody ever confirms', () => {
  const { flights, lost } = open()
  flights.add(fly(1, 0, true))
  flights.add(fly(2, 0))
  flights.expire(1000)
  expect(lost).toEqual([2])

  flights.expire(20_000)
  expect(lost).toEqual([2, 1])
  expect(flights.oldest).toBeNull()
})
