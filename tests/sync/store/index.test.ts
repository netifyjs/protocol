import { expect, test } from 'bun:test'

import {
  EntityStore,
  type LeaveReason,
} from '../../../src/client/entities/index.ts'
import { State } from '../../../src/control/index.ts'
import { Entity, Field, type AnyEntity } from '../../../src/index.ts'
import { EntityKinds } from '../../../src/sync/kinds/index.ts'
import { FrameStamp } from '../../../src/sync/stamp/index.ts'
import { SyncArena } from '../../../src/sync/world/arena/index.ts'

/**
 * Something with two fields
 * @class
 */
class Crate extends Entity.of({ a: Field.uint8(), b: Field.uint8() }) {}

const kinds = new EntityKinds()
kinds.add<Crate>(3, Crate)

const stamped = (stamp: FrameStamp, ...bytes: readonly number[]): State => {
  const writer = new SyncArena()
  writer.start(0)
  stamp.write(writer, null)
  return State.of({ body: Uint8Array.from([...writer.copy(), ...bytes]) })
}

const frame = (
  tick: number,
  behind: number,
  ...bytes: readonly number[]
): State =>
  stamped(
    FrameStamp.of({
      epoch: 1,
      tick,
      time: tick * 50,
      turn: 0,
      frame: tick,
      behind,
    }),
    ...bytes,
  )

const update = 5 * 4 + 1
const enter = 5 * 8 + 3
const restart = 31
const full = (a: number, b: number): number[] => [enter, 3, a, b]
const first = (a: number): number[] => [update, 0b01, a]
const second = (b: number): number[] => [update, 0b10, b]
const hide = 5 * 16 + 7
const remove = [(5 * 32 + 15) | 0x80, 1]

const open = (): { store: EntityStore; news: string[] } => {
  const store = new EntityStore(kinds)
  const news: string[] = []
  store.listeners.onEnter(Crate, (): void => {
    news.push('enter')
  })
  store.listeners.onLeave(
    Crate,
    (_entity: AnyEntity, reason: LeaveReason): void => {
      news.push(reason)
    },
  )
  return { store, news }
}

test('keeps the newest value of each field in any order', () => {
  const { store } = open()
  store.apply(frame(1, 0, ...full(1, 1)))
  store.apply(frame(4, 3, ...first(4)))
  store.apply(frame(3, 2, ...first(3)))
  store.apply(frame(2, 1, ...second(2)))
  expect(store.entities.get(5)?.toJSON()).toEqual({ id: 5, a: 4, b: 2 })

  store.apply(frame(6, 5, ...full(6, 6)))
  store.apply(frame(5, 4, ...full(5, 5)))
  expect(store.entities.get(5)?.toJSON()).toEqual({ id: 5, a: 6, b: 6 })
})

test('ignores an entity that arrives after it already left', () => {
  const { store, news } = open()
  store.apply(frame(5, 3, ...remove))
  store.apply(frame(2, 0, ...full(1, 1)))
  expect(store.entities.size).toBe(0)
  expect(news).toEqual([])
})

test('reads past late updates for entities that are gone', () => {
  const { store, news } = open()
  store.apply(frame(1, 0, ...full(1, 1)))
  store.apply(frame(4, 2, hide))
  store.apply(frame(6, 4, ...remove))
  store.apply(frame(3, 1, ...first(9), 1 * 8 + 3, 3, 7, 7))
  expect([...store.entities.keys()]).toEqual([6])
  expect(news).toEqual(['enter', 'hidden', 'enter'])

  store.apply(frame(8, 0, ...full(8, 8)))
  store.apply(frame(7, 0, hide))
  expect(store.entities.get(5)?.toJSON()).toEqual({ id: 5, a: 8, b: 8 })
})

test('drops frames the server gave up on and confirms the rest', () => {
  const { store } = open()
  store.apply(frame(1, 0, ...full(1, 1)))
  store.apply(frame(3, 0, ...first(3)))
  expect(store.apply(frame(2, 0, ...second(9)))).toBeNull()
  store.apply(frame(5, 2, ...first(5)))

  const seen = store.seen()
  expect(seen.newest).toBe(5)
  expect([...seen.before]).toEqual([0b10])
  expect(store.seen(3).newest).toBe(3)
})

test('refuses frames that make no sense', () => {
  const bodies = [
    first(1),
    [enter, 9, 1, 1],
    [enter, 3, 1],
    [...full(1, 1), restart, update, 0b100, 1],
    [...full(1, 1), restart, update, 0],
    [...full(1, 1), restart, 5 * 2, 1],
    [...full(1, 1), restart],
    [...full(1, 1), restart, restart, enter, 3, 1, 1],
    [...full(1, 1), 63],
  ]
  for (const body of bodies) {
    const { store } = open()
    expect((): unknown => store.apply(frame(1, 0, ...body))).toThrow()
  }
})

test('starts over with each new view', () => {
  const { store, news } = open()
  store.apply(frame(9, 0, ...full(1, 1)))
  store.apply(stamped(FrameStamp.end(2)))
  expect(store.apply(frame(10, 0, ...full(1, 1)))).toBeNull()
  expect(store.entities.size).toBe(0)
  expect(news).toEqual(['enter', 'hidden'])
})

test('tells of a new view once its first frame is read', () => {
  const { store, news } = open()
  store.apply(frame(9, 0, ...full(1, 1)))
  const next = FrameStamp.of({
    epoch: 2,
    tick: 10,
    time: 500,
    turn: 0,
    frame: 10,
    behind: 0,
  })
  let size = 0
  store.listeners.onLeave(Crate, (): void => {
    size = store.entities.size
    throw new Error('Listener is broken')
  })
  expect((): unknown => store.apply(stamped(next, ...full(2, 2)))).toThrow(
    'Listener is broken',
  )
  expect(news).toEqual(['enter', 'hidden'])
  expect(size).toBe(1)
  expect(store.entities.get(5)?.toJSON()).toEqual({ id: 5, a: 2, b: 2 })
})
