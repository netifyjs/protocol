import { expect, test } from 'bun:test'

import { EmbeddedChannel } from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  JsonProtocol,
  Packet,
  PacketRooms,
  Session,
} from '../../src/index.ts'

/**
 * Announcement broadcast inside a room
 * @class
 */
class Notice extends Packet.of({ text: Field.string({ max: 32 }) }) {}

test('manages room membership, broadcasts and cleans up on disconnect', async (): Promise<void> => {
  const protocol = JsonProtocol.of().add<Notice>('notice', Notice)
  const rooms = PacketRooms.of<string>()
  const alphaChannel = EmbeddedChannel.of(protocol.codec())
  const betaChannel = EmbeddedChannel.of(protocol.codec())
  const gammaChannel = EmbeddedChannel.of(protocol.codec())

  const alpha = Session.of<string>(alphaChannel)
  const beta = Session.of<string>(betaChannel)
  const gamma = Session.of<string>(gammaChannel)
  alpha.user = 'alpha'
  beta.user = 'beta'
  gamma.user = 'gamma'

  expect<boolean>(rooms.join('lobby', alpha)).toBe(true)
  expect<boolean>(rooms.join('lobby', alpha)).toBe(true)
  expect<boolean>(rooms.join('lobby', beta)).toBe(true)
  expect<boolean>(rooms.join('arena', alpha)).toBe(true)
  expect<boolean>(rooms.join('arena', gamma)).toBe(true)

  expect<number>(rooms.size).toBe(2)
  expect<number>(rooms.count('lobby')).toBe(2)
  expect<number>(rooms.count('missing')).toBe(0)
  expect<boolean>(rooms.has('lobby', alpha)).toBe(true)
  expect<boolean>(rooms.has('lobby', gamma)).toBe(false)
  expect<readonly string[]>(rooms.of(alpha)).toEqual(['lobby', 'arena'])
  expect<boolean>(rooms.group('lobby') !== null).toBe(true)
  expect<boolean>(rooms.group('missing') === null).toBe(true)

  rooms.send('lobby', Notice.of({ text: 'hello' }), {
    /**
     * Skip the sender
     */
    except: alpha,
  })
  rooms.send('missing', Notice.of({ text: 'nobody' }))

  expect<Uint8Array | null>(alphaChannel.readOutbound()).toBeNull()
  const betaBytes = betaChannel.readOutbound()
  expect<string>(new TextDecoder().decode(betaBytes ?? new Uint8Array())).toBe(
    '{"type":"notice","text":"hello"}\n',
  )

  rooms.sendWhere(
    'arena',
    Notice.of({ text: 'fight' }),
    (session: Session<string>): boolean => session.user === 'gamma',
  )
  expect<Uint8Array | null>(alphaChannel.readOutbound()).toBeNull()
  const gammaBytes = gammaChannel.readOutbound()
  expect<string>(new TextDecoder().decode(gammaBytes ?? new Uint8Array())).toBe(
    '{"type":"notice","text":"fight"}\n',
  )

  expect<boolean>(rooms.leave('lobby', beta)).toBe(true)
  expect<boolean>(rooms.leave('lobby', beta)).toBe(false)
  expect<number>(rooms.count('lobby')).toBe(1)

  await alpha.close()
  expect<boolean>(rooms.has('lobby', alpha)).toBe(false)
  expect<boolean>(rooms.has('arena', alpha)).toBe(false)
  expect<readonly string[]>(rooms.of(alpha)).toEqual([])
  expect<number>(rooms.size).toBe(1)
  expect<boolean>(rooms.group('lobby') === null).toBe(true)
  expect<number>(rooms.count('arena')).toBe(1)

  expect<boolean>(rooms.join('lobby', alpha)).toBe(false)

  expect<number>(rooms.leaveAll(gamma)).toBe(1)
  expect<number>(rooms.leaveAll(gamma)).toBe(0)
  expect<number>(rooms.size).toBe(0)

  expect<boolean>(rooms.join('temp', beta)).toBe(true)
  rooms.clear()
  expect<number>(rooms.size).toBe(0)
  expect<readonly string[]>(rooms.of(beta)).toEqual([])
})

test('enforces room, member and per-session capacity caps and rejects invalid options', (): void => {
  const protocol = BinaryProtocol.of({
    /**
     * Two-byte frame length
     */
    length: 2,
    /**
     * One-byte opcode
     */
    opcode: 1,
  }).add<Notice>(1, Notice)
  const rooms = PacketRooms.of<unknown>({
    /**
     * Cap total rooms
     */
    maxRooms: 2,
    /**
     * Cap members per room
     */
    maxMembersPerRoom: 2,
    /**
     * Cap rooms per session
     */
    maxRoomsPerSession: 1,
  })

  const first = Session.of<unknown>(EmbeddedChannel.of(protocol.codec()))
  const second = Session.of<unknown>(EmbeddedChannel.of(protocol.codec()))
  const third = Session.of<unknown>(EmbeddedChannel.of(protocol.codec()))

  expect<boolean>(rooms.join('one', first)).toBe(true)
  expect<boolean>(rooms.join('two', first)).toBe(false)
  expect<boolean>(rooms.join('one', second)).toBe(true)
  expect<boolean>(rooms.join('one', third)).toBe(false)
  expect<boolean>(rooms.join('two', third)).toBe(true)

  const fourth = Session.of<unknown>(EmbeddedChannel.of(protocol.codec()))
  expect<boolean>(rooms.join('three', fourth)).toBe(false)
  expect<number>(rooms.size).toBe(2)

  expect<() => boolean>((): boolean => rooms.join('', first)).toThrow(
    'Room name is invalid',
  )
  expect<() => PacketRooms>((): PacketRooms =>
    PacketRooms.of<unknown>({
      /**
       * Negative cap is invalid
       */
      maxRooms: -1,
    }),
  ).toThrow('Max rooms is invalid')
  expect<() => PacketRooms>((): PacketRooms =>
    PacketRooms.of<unknown>({
      /**
       * Fractional cap is invalid
       */
      maxMembersPerRoom: 1.5,
    }),
  ).toThrow('Max members per room is invalid')
  expect<() => PacketRooms>((): PacketRooms =>
    PacketRooms.of<unknown>({
      /**
       * Negative per-session cap is invalid
       */
      maxRoomsPerSession: -2,
    }),
  ).toThrow('Max rooms per session is invalid')
  expect<() => PacketRooms>((): PacketRooms =>
    PacketRooms.of<unknown>({
      /**
       * Negative name length cap is invalid
       */
      maxNameLength: -1,
    }),
  ).toThrow('Max name length is invalid')

  const bounded = PacketRooms.of<unknown>({
    /**
     * Short room name cap
     */
    maxNameLength: 4,
  })
  expect<boolean>(bounded.join('abcd', first)).toBe(true)
  expect<boolean>(bounded.join('abcde', first)).toBe(false)
})
