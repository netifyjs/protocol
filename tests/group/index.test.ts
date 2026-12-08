import { expect, test } from 'bun:test'

import { Channel } from '@netifyjs/netify'

import { BinaryProtocol, Field, Packet, Session } from '../../src/index.ts'
import { Notes } from '../fixtures/tally/index.ts'
import { Wire } from '../fixtures/wire/index.ts'

/**
 * Someone's score going up
 * @class
 */
class Score extends Packet.of({ points: Field.uint32() }) {}

test('encodes once for every member but the one left out and forgets those who leave', async (): Promise<void> => {
  const protocol = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Score>(
    1,
    Score,
  )
  const wires = [new Wire(), new Wire(), new Wire()]
  const sessions = wires.map((wire: Wire): Session<string> => {
    const channel = new Channel(wire, {
      /**
       * Keeps failures out of the test output
       */
      logger: new Notes(),
    })
    channel.activate()
    return Session.of<string>(channel)
  })
  const [first, second, third] = sessions
  if (first === undefined || second === undefined || third === undefined) {
    throw new Error('Sessions are missing')
  }

  const room = protocol.group<string>()
  for (const session of sessions) room.add(session)

  expect<number>(room.send(Score.of({ points: 42 }), first)).toBe(2)
  await second.channel.flushed()

  expect<number[]>([...(wires[0]?.bytes ?? [])]).toEqual([])
  expect<number[]>([...(wires[1]?.bytes ?? [])]).toEqual([0, 5, 1, 0, 0, 0, 42])
  expect<number[]>([...(wires[2]?.bytes ?? [])]).toEqual([0, 5, 1, 0, 0, 0, 42])

  await third.close()

  expect<boolean>(room.has(third)).toBe(false)
  expect<Session<string>[]>([...room]).toEqual([first, second])
  expect((): number => room.send(new Date())).toThrow('Packet is unknown')
})
