import { expect, test } from 'bun:test'

import {
  BinaryProtocol,
  Field,
  Invalid,
  JsonProtocol,
  MessagePackProtocol,
  Opened,
  Packet,
  PacketDispatcher,
  ProtocolTest,
  on,
  when,
  type Session,
} from '../../src/index.ts'

/**
 * Client ping packet
 * @class
 */
class Ping extends Packet.of({ sequence: Field.uint32() }) {}

/**
 * Server pong packet
 * @class
 */
class Pong extends Packet.of({ sequence: Field.uint32() }) {}

/**
 * Async request packet
 * @class
 */
class Delayed extends Packet.of({ label: Field.string({ max: 16 }) }) {}

/**
 * Echo handler covering sync, batch, async and invalid events
 * @class
 */
class Echo {
  /**
   * Opened event count
   */
  public openedCount: number

  /**
   * Invalid packet reasons recorded
   */
  public readonly invalid: string[]

  /**
   * Starts empty
   */
  public constructor() {
    this.openedCount = 0
    this.invalid = []
  }

  /**
   * Counts connection open events
   */
  @when<Opened>(Opened)
  public opened(): void {
    this.openedCount += 1
  }

  /**
   * Records invalid inbound packets
   * @param session connection
   * @param event invalid details
   */
  @when<Invalid>(Invalid)
  public bad(session: Session<string>, event: Invalid): void {
    this.invalid.push(event.error.message)
  }

  /**
   * Answers each ping with two pongs via sendMany
   * @param session connection
   * @param packet ping request
   */
  @on<Ping>(Ping)
  public ping(session: Session<string>, packet: Ping): void {
    session.sendMany([
      Pong.of({ sequence: packet.sequence }),
      Pong.of({ sequence: packet.sequence + 1 }),
    ])
  }

  /**
   * Replies asynchronously after a short delay
   * @param session connection
   * @param packet delayed request
   */
  @on<Delayed>(Delayed)
  public async delayed(
    session: Session<string>,
    packet: Delayed,
  ): Promise<void> {
    await Promise.resolve()
    session.user = packet.label
    session.send(Pong.of({ sequence: packet.label.length }))
  }
}

test('round-trips stream packets, batches, async handlers and raw invalid frames', async (): Promise<void> => {
  const protocol = BinaryProtocol.of({
    /**
     * Two-byte frame length
     */
    length: 2,
    /**
     * One-byte opcode
     */
    opcode: 1,
    /**
     * Emit invalid frames for sendRaw test
     */
    invalid: {
      /**
       * Emit Invalid events
       */
      action: 'emit',
    },
  })
    .add<Ping>(1, Ping)
    .add<Pong>(2, Pong)
    .add<Delayed>(3, Delayed)

  const echo = new Echo()
  const harness = ProtocolTest.open<string>({
    /**
     * Binary protocol under test
     */
    protocol,
    /**
     * Dispatcher with Echo handler
     */
    dispatcher: PacketDispatcher.of<string>().add<Echo>(echo),
  })

  expect<number>(echo.openedCount).toBe(1)

  harness.send(Ping.of({ sequence: 5 }))
  const first = harness.expect<Pong>(Pong)
  expect<number>(first.sequence).toBe(5)
  const rest = harness.readAll()
  expect<number>(rest.length).toBe(1)
  expect<number>((rest[0] as Pong).sequence).toBe(6)
  expect<unknown>(harness.read<unknown>()).toBeNull()
  expect<() => Pong>((): Pong => harness.expect<Pong>(Pong)).toThrow(
    'Packet is missing',
  )

  harness.send(Delayed.of({ label: 'hello' }))
  await harness.settle()
  expect<string | null>(harness.session.user).toBe('hello')
  expect<() => Ping>((): Ping => harness.expect<Ping>(Ping)).toThrow(
    'Packet is unexpected',
  )

  harness.sendRaw(new Uint8Array([0, 1, 99]))
  expect<string[]>(echo.invalid).toEqual(['Packet is unknown'])

  await harness.close()
  expect<boolean>(harness.channel.isActive).toBe(false)
})

test('round-trips JSON, binary and MessagePack protocols over websocket transport', async (): Promise<void> => {
  const json = JsonProtocol.of({
    /**
     * Emit invalid frames
     */
    invalid: {
      /**
       * Emit Invalid events
       */
      action: 'emit',
    },
  })
    .add<Ping>('ping', Ping)
    .add<Pong>('pong', Pong)
  const jsonEcho = new Echo()
  const jsonHarness = ProtocolTest.open<string>({
    /**
     * JSON protocol
     */
    protocol: json,
    /**
     * Dispatcher
     */
    dispatcher: PacketDispatcher.of<string>().add<Echo>(jsonEcho),
    /**
     * WebSocket framing
     */
    transport: 'websocket',
  })

  expect<number>(jsonEcho.openedCount).toBe(1)
  jsonHarness.send(Ping.of({ sequence: 10 }))
  const jsonReplies = jsonHarness.readAll()
  expect<number[]>(
    jsonReplies.map((packet: unknown): number => (packet as Pong).sequence),
  ).toEqual([10, 11])

  jsonHarness.sendRaw(new TextEncoder().encode('{"type":"unknown"}'))
  expect<string[]>(jsonEcho.invalid).toEqual(['Packet is unknown'])
  await jsonHarness.close()

  const binary = BinaryProtocol.of({
    /**
     * Two-byte frame length
     */
    length: 2,
    /**
     * One-byte opcode
     */
    opcode: 1,
  })
    .add<Ping>(1, Ping)
    .add<Pong>(2, Pong)
  const binaryHarness = ProtocolTest.open<string>({
    /**
     * Binary protocol
     */
    protocol: binary,
    /**
     * Dispatcher
     */
    dispatcher: PacketDispatcher.of<string>().add<Echo>(new Echo()),
    /**
     * WebSocket framing
     */
    transport: 'websocket',
  })
  binaryHarness.send(Ping.of({ sequence: 20 }))
  expect<number>(binaryHarness.expect<Pong>(Pong).sequence).toBe(20)
  expect<number>(binaryHarness.expect<Pong>(Pong).sequence).toBe(21)
  await binaryHarness.close()

  const msgpack = MessagePackProtocol.of()
    .add<Ping>('ping', Ping)
    .add<Pong>('pong', Pong)
  const msgpackHarness = ProtocolTest.open<string>({
    /**
     * MessagePack protocol
     */
    protocol: msgpack,
    /**
     * Dispatcher
     */
    dispatcher: PacketDispatcher.of<string>().add<Echo>(new Echo()),
    /**
     * WebSocket framing
     */
    transport: 'websocket',
  })
  msgpackHarness.send(Ping.of({ sequence: 30 }))
  expect<number>(msgpackHarness.expect<Pong>(Pong).sequence).toBe(30)
  expect<number>(msgpackHarness.expect<Pong>(Pong).sequence).toBe(31)
  await msgpackHarness.close()
})
