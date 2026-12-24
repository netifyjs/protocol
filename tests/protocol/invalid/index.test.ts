import { expect, test } from 'bun:test'
import { encode } from '@msgpack/msgpack'
import {
  BinaryWebSocketFrame,
  ByteBuf,
  EmbeddedChannel,
  ReliableBootstrap,
  TextWebSocketFrame,
  type DatagramChannel,
} from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  Invalid,
  JsonProtocol,
  MessagePackProtocol,
  Packet,
  PacketDispatcher,
  type BinaryOptions,
  type ReliableCodec,
  type Session,
  on,
  when,
} from '../../../src/index.ts'

/**
 * Validated chat line
 * @class
 */
class Message extends Packet.of({
  text: Field.string({ min: 1, max: 8 }),
}) {}

/**
 * Packet overriding protocol close policy to emit invalid events
 * @class
 */
class SoftMessage extends Packet.of(
  {
    text: Field.string({ min: 1, max: 8 }),
  },
  {
    /**
     * Emit invalid events for this packet
     */
    invalid: {
      /**
       * Emit instead of closing
       */
      action: 'emit',
    },
  },
) {}

/**
 * Records valid messages and invalid packet events
 * @class
 */
class Collector {
  /**
   * Valid messages received
   */
  public readonly valid: string[]

  /**
   * Invalid events received
   */
  public readonly invalid: Invalid[]

  /**
   * Starts empty
   */
  public constructor() {
    this.valid = []
    this.invalid = []
  }

  /**
   * Records a valid message
   * @param session sender session
   * @param packet decoded message
   */
  @on<Message>(Message)
  public onMessage(session: Session, packet: Message): void {
    this.valid.push(packet.text)
  }

  /**
   * Records a valid soft message
   * @param session sender session
   * @param packet decoded message
   */
  @on<SoftMessage>(SoftMessage)
  public onSoft(session: Session, packet: SoftMessage): void {
    this.valid.push(`soft:${packet.text}`)
  }

  /**
   * Records an invalid packet event
   * @param session sender session
   * @param event invalid packet details
   */
  @when<Invalid>(Invalid)
  public onInvalid(session: Session, event: Invalid): void {
    this.invalid.push(event)
  }
}

test('supports emit, drop, per-packet overrides and maxPerSession without swallowing framing errors', async (): Promise<void> => {
  const emittingJson = JsonProtocol.of({
    /**
     * Frame cap
     */
    maxFrameLength: 128,
    /**
     * Emit invalid events up to 2 strikes
     */
    invalid: {
      /**
       * Emit Invalid events
       */
      action: 'emit',
      /**
       * Close on second invalid packet
       */
      maxPerSession: 2,
    },
  }).add<Message>('msg', Message)

  const collector = new Collector()
  const jsonChannel = EmbeddedChannel.of(
    emittingJson.codec(),
    PacketDispatcher.of<unknown>().add<Collector>(collector),
  )

  const encoder = new TextEncoder()
  jsonChannel.writeInbound(
    encoder.encode(
      '{"type":"msg","text":"ok1"}\n' +
        '{"type":"msg","text":"waytoolongtext"}\n' +
        '{"type":"msg","text":"ok2"}\n',
    ),
  )
  expect<string[]>(collector.valid).toEqual(['ok1', 'ok2'])
  expect<number>(collector.invalid.length).toBe(1)
  expect<string | undefined>(collector.invalid[0]?.reason).toBe(
    'Text is too long',
  )
  expect<number | undefined>(collector.invalid[0]?.count).toBe(1)
  expect<boolean>((collector.invalid[0]?.raw.length ?? 0) > 0).toBe(true)
  expect<boolean>(jsonChannel.isActive).toBe(true)

  expect<() => unknown>((): unknown =>
    jsonChannel.writeInbound(encoder.encode('{"type":"msg","text":""}\n')),
  ).toThrow('Too many invalid packets')
  expect<number>(collector.invalid.length).toBe(2)
  expect<number | undefined>(collector.invalid[1]?.count).toBe(2)
  expect<boolean>(jsonChannel.isActive).toBe(false)

  const droppingBinary = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Small frame cap
     */
    maxFrameLength: 32,
    /**
     * Silently drop invalid frames
     */
    invalid: {
      /**
       * Drop bad packets
       */
      action: 'drop',
    },
  }).add<Message>(1, Message)

  const dropCollector = new Collector()
  const dropChannel = EmbeddedChannel.of(
    droppingBinary.codec(),
    PacketDispatcher.of<unknown>().add<Collector>(dropCollector),
  )
  const goodFrame =
    droppingBinary.encode(Message.of({ text: 'hi' })) ?? new Uint8Array()
  const badBodyFrame = new Uint8Array([0, 3, 1, 0, 0])
  const merged = new Uint8Array(badBodyFrame.length + goodFrame.length)
  merged.set(badBodyFrame, 0)
  merged.set(goodFrame, badBodyFrame.length)
  dropChannel.writeInbound(merged)

  expect<string[]>(dropCollector.valid).toEqual(['hi'])
  expect<number>(dropCollector.invalid.length).toBe(0)
  expect<boolean>(dropChannel.isActive).toBe(true)

  expect<() => unknown>((): unknown =>
    dropChannel.writeInbound(new Uint8Array([0, 60, 1])),
  ).toThrow('Frame is too large')
  expect<boolean>(dropChannel.isActive).toBe(false)

  const overrideBinary = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
  })
    .add<Message>(1, Message)
    .add<SoftMessage>(2, SoftMessage)

  const overrideCollector = new Collector()
  const overrideChannel = EmbeddedChannel.of(
    overrideBinary.codec(),
    PacketDispatcher.of<unknown>().add<Collector>(overrideCollector),
  )
  overrideChannel.writeInbound(new Uint8Array([0, 3, 2, 0, 0]))
  const softOk =
    overrideBinary.encode(SoftMessage.of({ text: 'ok' })) ?? new Uint8Array()
  overrideChannel.writeInbound(softOk)

  expect<number>(overrideCollector.invalid.length).toBe(1)
  expect<string[]>(overrideCollector.valid).toEqual(['soft:ok'])
  expect<boolean>(overrideChannel.isActive).toBe(true)

  expect<() => unknown>((): unknown =>
    overrideChannel.writeInbound(new Uint8Array([0, 3, 1, 0, 0])),
  ).toThrow('Text is too short')
  expect<boolean>(overrideChannel.isActive).toBe(false)

  const wsJson = JsonProtocol.of({
    /**
     * Emit invalid frames on WebSocket
     */
    invalid: {
      /**
       * Emit Invalid events
       */
      action: 'emit',
    },
  }).add<Message>('msg', Message)
  const wsCollector = new Collector()
  const wsChannel = EmbeddedChannel.of(
    wsJson.websocket(),
    PacketDispatcher.of<unknown>().add<Collector>(wsCollector),
  )
  wsChannel.writeInbound(
    new TextWebSocketFrame(encoder.encode('{"type":"msg","text":""}')),
    new TextWebSocketFrame(encoder.encode('{"type":"msg","text":"ws"}')),
  )
  expect<number>(wsCollector.invalid.length).toBe(1)
  expect<string[]>(wsCollector.valid).toEqual(['ws'])
  expect<boolean>(wsChannel.isActive).toBe(true)

  const wsMsgpack = MessagePackProtocol.of({
    /**
     * Emit invalid frames on MessagePack WebSocket
     */
    invalid: {
      /**
       * Emit Invalid events
       */
      action: 'emit',
    },
  }).add<Message>('msg', Message)
  const mpCollector = new Collector()
  const mpChannel = EmbeddedChannel.of(
    wsMsgpack.websocket(),
    PacketDispatcher.of<unknown>().add<Collector>(mpCollector),
  )
  mpChannel.writeInbound(
    new BinaryWebSocketFrame(encode({ type: 'msg', text: '' })),
    new BinaryWebSocketFrame(encode({ type: 'msg', text: 'mp' })),
  )
  expect<number>(mpCollector.invalid.length).toBe(1)
  expect<string[]>(mpCollector.valid).toEqual(['mp'])
  expect<boolean>(mpChannel.isActive).toBe(true)

  const udpServerProtocol = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Emit invalid packets over Reliable UDP
     */
    invalid: {
      /**
       * Emit Invalid events
       */
      action: 'emit',
    },
  }).add<Message>(1, Message)
  const udpCollector = new Collector()
  const server = await new ReliableBootstrap()
    .handler((channel: DatagramChannel): void => {
      channel.pipeline
        .addLast<ReliableCodec>('codec', udpServerProtocol.reliable())
        .addLast<PacketDispatcher>(
          'dispatch',
          PacketDispatcher.of<unknown>().add<Collector>(udpCollector),
        )
    })
    .bind({
      /**
       * Localhost bind
       */
      hostname: '127.0.0.1',
    })
  const client = await new ReliableBootstrap().connect({
    /**
     * Localhost target
     */
    hostname: '127.0.0.1',
    /**
     * Server ephemeral port
     */
    port: server.channel.localAddress.port,
  })

  try {
    client.peer.send(0, new Uint8Array([0, 3, 1, 0, 0]))
    client.peer.send(
      0,
      udpServerProtocol.encode(Message.of({ text: 'udp' })) ?? new Uint8Array(),
    )
    const deadline = Date.now() + 2000
    while (
      (udpCollector.valid.length < 1 || udpCollector.invalid.length < 1) &&
      Date.now() < deadline
    ) {
      await Bun.sleep(5)
    }

    expect<number>(udpCollector.invalid.length).toBe(1)
    expect<string[]>(udpCollector.valid).toEqual(['udp'])
  } finally {
    await client.channel.close()
    await server.channel.close()
  }

  const sharedJson = JsonProtocol.of()
    .add<Message>('msg', Message)
    .add<SoftMessage>('soft', SoftMessage)
  expect<() => unknown>((): unknown =>
    sharedJson.message('{"type":"soft","text":""}'),
  ).toThrow('Text is too short')

  const strictCollector = new Collector()
  const strictChannel = EmbeddedChannel.of(
    sharedJson.codec(),
    PacketDispatcher.of<unknown>().add<Collector>(strictCollector),
  )
  expect<() => unknown>((): unknown =>
    strictChannel.writeInbound(encoder.encode('{"type":"msg","text":""}\n')),
  ).toThrow('Text is too short')
  expect<number>(strictCollector.invalid.length).toBe(0)
  expect<boolean>(strictChannel.isActive).toBe(false)

  const deepChannel = EmbeddedChannel.of(
    sharedJson.codec(),
    PacketDispatcher.of<unknown>().add<Collector>(new Collector()),
  )
  const nestedBrackets = `${'['.repeat(400)}${']'.repeat(400)}\n`
  expect<() => unknown>((): unknown =>
    deepChannel.writeInbound(encoder.encode(nestedBrackets)),
  ).toThrow('Packet is too deep')
  expect<boolean>(deepChannel.isActive).toBe(false)

  const versionedDrop = BinaryProtocol.of({
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Drop invalid frames after handshake
     */
    invalid: {
      /**
       * Drop bad packets
       */
      action: 'drop',
    },
  })
    .add<Message>(1, Message)
    .versioned({
      /**
       * Protocol version
       */
      version: 1,
    })
  const preHandshakeChannel = EmbeddedChannel.of(
    versionedDrop.codec(),
    PacketDispatcher.of<unknown>(),
  )
  expect<() => unknown>((): unknown =>
    preHandshakeChannel.writeInbound(new Uint8Array([0, 3, 1, 0, 0])),
  ).toThrow('Text is too short')
  expect<boolean>(preHandshakeChannel.isActive).toBe(false)
})

test('applies a compressed packet override to its own connection', (): void => {
  /**
   * Roomier packet the client gets past its own checks
   * @class
   */
  class LooseMessage extends Packet.of({
    text: Field.string({ max: 200 }),
  }) {}

  const layout: BinaryOptions = {
    /**
     * Two byte length
     */
    length: 2,
    /**
     * One byte opcode
     */
    opcode: 1,
    /**
     * Compress packets of 32 bytes and up
     */
    compression: {
      threshold: 32,
    },
  }
  const server = BinaryProtocol.of(layout)
    .add<Message>(1, Message)
    .add<SoftMessage>(2, SoftMessage)
  const client = BinaryProtocol.of(layout).add<LooseMessage>(2, LooseMessage)
  const loose = client.encode(LooseMessage.of({ text: 'a'.repeat(200) }))
  if (loose === null) throw new Error('Packet did not encode')

  const collector = new Collector()
  const lenient = EmbeddedChannel.of(
    server.codec(),
    PacketDispatcher.of<unknown>().add<Collector>(collector),
  )
  const strict = EmbeddedChannel.of(
    server.codec(),
    PacketDispatcher.of<unknown>().add<Collector>(collector),
  )

  expect<number | undefined>(loose[2]).toBe(1)
  expect<() => unknown>((): unknown =>
    server.decode(ByteBuf.wrap(loose)),
  ).toThrow('Text is too long')

  lenient.writeInbound(loose)
  expect<string[]>(
    collector.invalid.map((event: Invalid): string => event.reason),
  ).toEqual(['Text is too long'])
  expect<boolean>(lenient.isActive).toBe(true)

  expect<() => unknown>((): unknown =>
    strict.writeInbound(new Uint8Array([0, 3, 0, 1, 0])),
  ).toThrow()
  expect<boolean>(strict.isActive).toBe(false)
})
