import { expect, test } from 'bun:test'

import { MotionTrack } from '../../../src/motion/track/index.ts'

const at = (track: MotionTrack, time: number): number[] => {
  const out: number[] = []
  track.read(time, out)
  return out
}

test('moves evenly and stands still between moves', () => {
  const track = new MotionTrack({ circles: [0], jump: Infinity })
  track.add(100, 50, [0], 0)
  track.add(150, 100, [10], 0)
  track.add(400, 350, [20], 0)

  expect(at(track, 0)).toEqual([0])
  expect(at(track, 125)).toEqual([5])
  expect(at(track, 300)).toEqual([10])
  expect(at(track, 375)).toEqual([15])
  expect(at(track, 900)).toEqual([20])
})

test('turns the short way and skips teleports', () => {
  const track = new MotionTrack({ circles: [0, 360], jump: 50 })
  track.add(0, 0, [0, 350], 0)
  track.add(100, 0, [10, 10], 0)
  track.add(200, 100, [500, 10], 0)

  expect(at(track, 50)).toEqual([5, 360])
  expect(at(track, 199)).toEqual([10, 10])
  expect(at(track, 200)).toEqual([500, 10])
})

test('remembers as far back as it has to', () => {
  const track = new MotionTrack({ circles: [0], jump: Infinity })
  for (let time = 0; time < 500; time++) {
    track.add(time * 10, time * 10 - 10, [time], time * 10 - 1000)
    if (time < 100) continue

    expect(at(track, time * 10 - 995)[0]).toBeCloseTo(time - 99.5)
    expect(at(track, time * 10)).toEqual([time])
  }
})
