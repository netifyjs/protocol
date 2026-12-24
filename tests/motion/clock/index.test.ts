import { expect, test } from 'bun:test'

import { PlaybackClock } from '../../../src/motion/clock/index.ts'

test('stays even and behind the newest tick on a shaky connection', () => {
  const clock = new PlaybackClock(null)
  const arrivals = Array.from({ length: 400 }, (_, tick) => ({
    tick: tick + 1,
    time: 5000 + tick * 50,
    now: tick * 50 + 80 + ((tick * 37) % 30),
  }))
  let shown = 0
  for (let now = 0; now < 19_000; now += 16) {
    while ((arrivals[0]?.now ?? Infinity) <= now) {
      const next = arrivals.shift()
      if (next !== undefined) clock.arrive(next.tick, next.time, next.now)
    }

    const time = clock.step(now)
    if (now > 4000) {
      expect(time - shown).toBeGreaterThan(16 * 0.89)
      expect(time - shown).toBeLessThan(16 * 1.11)
      expect(time).toBeLessThan(5000 + ((arrivals[0]?.tick ?? 0) - 2) * 50)
    }

    shown = time
  }
})

test('skips ahead after a long pause', () => {
  const clock = new PlaybackClock(100)
  clock.arrive(1, 1000, 50)
  expect(clock.step(50)).toBe(900)
  expect(clock.step(5050)).toBe(5900)
})

test('knows the tick before, even after a late or missed one', () => {
  const clock = new PlaybackClock(null)
  clock.arrive(1, 1000, 0)
  clock.arrive(2, 1050, 50)
  clock.arrive(3, 1200, 200)
  expect(clock.before).toBe(1050)

  clock.arrive(13, 1700, 700)
  expect(clock.before).toBeGreaterThan(1600)
  expect(clock.before).toBeLessThan(1700)
})

test('starts over in another world and shrugs off a bad moment', () => {
  const clock = new PlaybackClock(100)
  clock.arrive(1, 90_000, 0)
  clock.step(0)
  clock.step(NaN)
  expect(clock.step(50)).toBeGreaterThan(89_900)

  clock.reset()
  clock.arrive(1, 1000, 60)
  expect(clock.time).toBe(1000)
  expect(clock.oldest).toBe(1000)
  expect(clock.step(60)).toBe(900)

  clock.arrive(2, 60_000, 59_060)
  expect(clock.oldest).toBe(59_650)
})
