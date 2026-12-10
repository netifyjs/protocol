import { expect, test } from 'bun:test'

import {
  Channel,
  EmbeddedChannel,
  OutboundHandlerAdapter,
  TextWebSocketFrame,
  type HandlerContext,
} from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  JsonProtocol,
  Packet,
  PacketRooms,
  Session,
} from '../../src/index.ts'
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

  /**
   * Captures outbound messages written through a pipeline
   * @class
   */
  class Capture extends OutboundHandlerAdapter {
    /**
     * Messages written in order
     */
    public readonly sent: unknown[]

    /**
     * Starts empty
     */
    public constructor() {
      super()

      this.sent = []
    }

    /**
     * Notes one outbound message
     * @param context the connection
     * @param message what went out
     */
    public override write(context: HandlerContext, message: unknown): void {
      this.sent.push(message)
      context.write(message)
    }
  }

  const json = JsonProtocol.of().add<Score>('score', Score)
  const webRoom = json.group<string>()
  const captureA = new Capture()
  const captureB = new Capture()
  const alpha = EmbeddedChannel.of(captureA, json.websocket())
  const beta = EmbeddedChannel.of(captureB, json.websocket())
  webRoom.add(Session.of<string>(alpha)).add(Session.of<string>(beta))

  expect<number>(webRoom.send(Score.of({ points: 9 }))).toBe(2)

  const frameA = captureA.sent[0]
  const frameB = captureB.sent[0]
  expect<boolean>(frameA instanceof TextWebSocketFrame).toBe(true)
  expect<unknown>(frameA).toBe(frameB)
  if (frameA instanceof TextWebSocketFrame) {
    expect<string | null>(frameA.rawText).toBe('{"type":"score","points":9}')
    expect<number>(frameA.textByteLength).toBe(27)
    expect<boolean>(frameA.hasContent).toBe(false)
  }

  const empty = json.group<string>()
  expect<number>(empty.send(new Date())).toBe(0)
  const solo = json.group<string>()
  const soloSession = Session.of<string>(alpha)
  solo.add(soloSession)
  expect<number>(solo.send(new Date(), soloSession)).toBe(0)
})

test('encodes once for matching members in sendWhere and skips encoding on empty match', async (): Promise<void> => {
  const protocol = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Score>(
    1,
    Score,
  )
  const wires = [new Wire(), new Wire(), new Wire()]
  const sessions = wires.map((wire: Wire, index: number): Session<number> => {
    const channel = new Channel(wire, {
      /**
       * Keeps logs out of the test output
       */
      logger: new Notes(),
    })
    channel.activate()
    const session = Session.of<number>(channel)
    session.user = index
    return session
  })

  const room = protocol.group<number>()
  for (const session of sessions) room.add(session)

  room.sendWhere(new Date(), (): boolean => false)
  room.sendWhere(
    Score.of({ points: 77 }),
    (session: Session<number>): boolean => (session.user ?? -1) % 2 === 0,
  )
  await sessions[0]?.channel.flushed()
  await sessions[2]?.channel.flushed()

  expect<number[]>([...(wires[0]?.bytes ?? [])]).toEqual([0, 5, 1, 0, 0, 0, 77])
  expect<number[]>([...(wires[1]?.bytes ?? [])]).toEqual([])
  expect<number[]>([...(wires[2]?.bytes ?? [])]).toEqual([0, 5, 1, 0, 0, 0, 77])

  /**
   * Captures outbound WebSocket frames written through a pipeline
   * @class
   */
  class FrameCapture extends OutboundHandlerAdapter {
    /**
     * Outbound frames seen in order
     */
    public readonly sent: unknown[]

    /**
     * Starts empty
     */
    public constructor() {
      super()

      this.sent = []
    }

    /**
     * Notes one outbound message
     * @param context the connection
     * @param message what went out
     */
    public override write(context: HandlerContext, message: unknown): void {
      this.sent.push(message)
      context.write(message)
    }
  }

  const json = JsonProtocol.of().add<Score>('score', Score)
  const webRoom = json.group<string>()
  const captures = [new FrameCapture(), new FrameCapture(), new FrameCapture()]
  const webSessions = captures.map(
    (capture: FrameCapture, index: number): Session<string> => {
      const channel = EmbeddedChannel.of(capture, json.websocket())
      const session = Session.of<string>(channel)
      session.user = index === 1 ? 'skip' : 'keep'
      webRoom.add(session)
      return session
    },
  )
  expect<number>(webSessions.length).toBe(3)

  webRoom.sendWhere(
    Score.of({ points: 12 }),
    (session: Session<string>): boolean => session.user === 'keep',
  )

  expect<boolean>(captures[0]?.sent[0] instanceof TextWebSocketFrame).toBe(true)
  expect<number>(captures[1]?.sent.length ?? 0).toBe(0)
  expect<unknown>(captures[0]?.sent[0]).toBe(captures[2]?.sent[0])
})

test('ignores closed sessions and detaches retired groups on leave', async (): Promise<void> => {
  const protocol = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Score>(
    1,
    Score,
  )
  const channel = EmbeddedChannel.of(protocol.codec())
  const session = Session.of<string>(channel)
  const temporary = protocol.group<string>()
  const kept = protocol.group<string>()

  temporary.add(session)
  kept.add(session)
  expect<boolean>(temporary.remove(session)).toBe(true)
  expect<boolean>(temporary.has(session)).toBe(false)
  expect<boolean>(kept.has(session)).toBe(true)

  const rooms = PacketRooms.of<string>({ protocol })
  expect<boolean>(rooms.join('lobby', session)).toBe(true)
  rooms.clear()
  expect<number>(rooms.size).toBe(0)

  const originalRemove = temporary.remove.bind(temporary)
  let retiredRemoves = 0
  temporary.remove = (member: Session<string>): boolean => {
    retiredRemoves += 1
    return originalRemove(member)
  }

  await session.close()
  expect<number>(retiredRemoves).toBe(0)
  expect<boolean>(kept.has(session)).toBe(false)
  expect<number>(kept.size).toBe(0)

  let encodesAfterClose = 0
  const originalEncode = protocol.encode.bind(protocol)
  protocol.encode = (packet: unknown): Uint8Array | null => {
    encodesAfterClose += 1
    return originalEncode(packet)
  }
  session.send(Score.of({ points: 5 }))
  expect<number>(encodesAfterClose).toBe(0)

  const fresh = protocol.group<string>()
  fresh.add(session)
  expect<number>(fresh.size).toBe(0)
  expect<boolean>(fresh.has(session)).toBe(false)
})
