import { expect, test } from 'bun:test'

import {
  BinaryWebSocketFrame,
  ByteBuf,
  DecoderError,
  EmbeddedChannel,
  TextWebSocketFrame,
} from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  JsonField,
  JsonProtocol,
  MessagePackProtocol,
  Packet,
  XmlProtocol,
} from '../../src/index.ts'

/**
 * Deterministic generator for repeatable fuzz cases
 * @class
 */
class Random {
  /**
   * Current xorshift32 state
   */
  private state: number

  /**
   * @param seed initial non-zero seed
   */
  public constructor(seed: number) {
    this.state = seed >>> 0 || 1
  }

  /**
   * Next unsigned 32-bit value
   */
  public next(): number {
    let value = this.state
    value ^= value << 13
    value ^= value >>> 17
    value ^= value << 5
    this.state = value >>> 0
    return this.state
  }

  /**
   * Random integer in [0, bound)
   * @param bound exclusive upper bound
   */
  public int(bound: number): number {
    return this.next() % bound
  }

  /**
   * Random byte buffer of length in [0, maxLength]
   * @param maxLength longest array to produce
   */
  public bytes(maxLength: number): Uint8Array {
    const length = this.int(maxLength + 1)
    const out = new Uint8Array(length)
    for (let index = 0; index < length; index++) {
      out[index] = this.next() & 0xff
    }

    return out
  }

  /**
   * Mutates a copy of a corpus seed with random byte edits
   * @param seed starting bytes
   */
  public mutate(seed: Uint8Array): Uint8Array {
    const interesting = [
      0x00, 0x01, 0x02, 0x0a, 0x0d, 0x22, 0x26, 0x3c, 0x3e, 0x5b, 0x5c, 0x5d,
      0x7b, 0x7d, 0x7f, 0x80, 0xc0, 0xc6, 0xd0, 0xd9, 0xdb, 0xde, 0xdf, 0xff,
    ]
    let out = Uint8Array.from(seed)
    const edits = 1 + this.int(6)
    for (let step = 0; step < edits; step++) {
      const mode = this.int(5)
      if (mode === 0 && out.length > 0) {
        const at = this.int(out.length)
        out[at] = (out[at] ?? 0) ^ (1 << this.int(8))
      } else if (mode === 1 && out.length > 0) {
        const at = this.int(out.length)
        out[at] = interesting[this.int(interesting.length)] ?? 0
      } else if (mode === 2 && out.length < 512) {
        const at = this.int(out.length + 1)
        const next = new Uint8Array(out.length + 1)
        next.set(out.subarray(0, at), 0)
        next[at] =
          interesting[this.int(interesting.length)] ?? this.next() & 0xff
        next.set(out.subarray(at), at + 1)
        out = next
      } else if (mode === 3 && out.length > 1) {
        const start = this.int(out.length)
        const end = Math.min(out.length, start + 1 + this.int(16))
        const next = new Uint8Array(out.length - (end - start))
        next.set(out.subarray(0, start), 0)
        next.set(out.subarray(end), start)
        out = next
      } else if (out.length > 0) {
        const at = this.int(out.length)
        out[at] = this.next() & 0xff
      }
    }

    return out
  }

  /**
   * Splits bytes into random chunks and feeds them into a channel
   * @param channel target channel
   * @param input raw bytes to feed
   */
  public feed(channel: EmbeddedChannel, input: Uint8Array): void {
    let offset = 0
    while (offset < input.length && channel.isActive) {
      const remaining = input.length - offset
      const step = 1 + this.int(Math.min(remaining, 24))
      channel.writeInbound(ByteBuf.wrap(input.subarray(offset, offset + step)))
      offset += step
    }
  }
}

/**
 * Nested sub-packet for schema fuzzing
 * @class
 */
class Vec extends Packet.of({
  x: Field.float32(),
  y: Field.int16(),
}) {}

/**
 * Rich packet exercising every compiled and fallback field kind
 * @class
 */
class FuzzPacket extends Packet.of({
  id: Field.uint32(),
  signed: Field.int32(),
  varnum: Field.varint(),
  big: Field.int64(),
  flag: Field.boolean(),
  kind: Field.choice(['a', 'b', 'c'] as const),
  name: Field.string({ max: 32, pattern: /^[a-z0-9_-]*$/ }),
  note: Field.optional(Field.string({ max: 24 })),
  blob: Field.bytes({ max: 32 }),
  pos: Field.packet(Vec),
  items: Field.list(Field.uint16(), { max: 8 }),
  tags: Field.map(Field.string({ max: 12 }), Field.string({ max: 12 }), {
    max: 4,
  }),
  pair: Field.tuple([Field.uint8(), Field.boolean()] as const),
  version: Field.literal(1),
  extra: Field.json({ depth: 4 }),
}) {}

/**
 * Compact packet exercising compiled JSON and XML byte decoders
 * @class
 */
class CompactPacket extends Packet.of({
  room: Field.int32(),
  score: Field.float64(),
  mode: Field.choice(['play', 'idle'] as const),
  text: Field.string({ max: 48 }),
  opt: Field.optional(Field.uint16()),
  nums: Field.list(Field.int16(), { max: 8 }),
  pos: Field.packet(Vec),
}) {}

/**
 * How many fuzz cases each format runs
 */
const iterations = Math.max(100, Number(Bun.env['FUZZ_ITERATIONS'] ?? '400'))

/**
 * Wraps raw payload with a 4-byte length prefix
 * @param payload body bytes
 */
const lengthFramed = (payload: Uint8Array): Uint8Array => {
  const out = new Uint8Array(4 + payload.length)
  new DataView(out.buffer).setUint32(0, payload.length)
  out.set(payload, 4)
  return out
}

/**
 * Checks that a fuzz failure is a clean decoder or channel rejection
 * @param error thrown value
 */
const expectCleanError = (error: unknown): void => {
  expect<boolean>(error instanceof DecoderError).toBe(true)
}

test('fuzzes BinaryProtocol and MessagePackProtocol against random and mutated wire inputs', (): void => {
  const random = new Random(0x13579bdf)
  const binary = BinaryProtocol.of({
    length: 4,
    opcode: 2,
    maxFrameLength: 1024,
  })
    .add<FuzzPacket>(1, FuzzPacket)
    .add<CompactPacket>(2, CompactPacket)
  const msgpack = MessagePackProtocol.of({ maxFrameLength: 1024 })
    .add<FuzzPacket>('fuzz', FuzzPacket)
    .add<CompactPacket>('compact', CompactPacket)

  const sampleFull = FuzzPacket.of({
    id: 42,
    signed: -1234,
    varnum: -55,
    big: 99n,
    flag: true,
    kind: 'b',
    name: 'player_1',
    note: 'hi',
    blob: Uint8Array.of(1, 2, 3),
    pos: Vec.of({ x: 1.5, y: -7 }),
    items: [1, 2, 3],
    tags: new Map<string, string>([['team', 'red']]),
    pair: [9, false],
    version: 1,
    extra: { ok: true },
  })
  const sampleCompact = CompactPacket.of({
    room: -5,
    score: 12.5,
    mode: 'play',
    text: 'hello',
    opt: 77,
    nums: [-1, 0, 2],
    pos: Vec.of({ x: 2.25, y: 8 }),
  })

  const binarySeeds: readonly Uint8Array[] = [
    binary.encode(sampleFull) ?? new Uint8Array(0),
    binary.encode(sampleCompact) ?? new Uint8Array(0),
  ]
  const msgpackSeeds: readonly Uint8Array[] = [
    msgpack.encode(sampleFull) ?? new Uint8Array(0),
    msgpack.encode(sampleCompact) ?? new Uint8Array(0),
    Uint8Array.of(0xdd, 0xff, 0xff, 0xff, 0xff),
    Uint8Array.of(0xdf, 0xff, 0xff, 0xff, 0xff),
    Uint8Array.of(0xdb, 0xff, 0xff, 0xff, 0xff),
  ]

  for (let run = 0; run < iterations; run++) {
    const binBody =
      run % 3 === 0
        ? random.bytes(200)
        : random.mutate(
            binarySeeds[random.int(binarySeeds.length)] ?? new Uint8Array(0),
          )
    const binChannel = EmbeddedChannel.of(binary.codec())
    try {
      random.feed(binChannel, lengthFramed(binBody))
      binChannel.checkException()
    } catch (error) {
      expectCleanError(error)
    }

    const binFrameChannel = EmbeddedChannel.of(binary.websocket())
    try {
      binFrameChannel.writeInbound(
        new BinaryWebSocketFrame(ByteBuf.wrap(binBody)),
      )
      binFrameChannel.checkException()
    } catch (error) {
      expectCleanError(error)
    }

    const mpBody =
      run % 3 === 0
        ? random.bytes(200)
        : random.mutate(
            msgpackSeeds[random.int(msgpackSeeds.length)] ?? new Uint8Array(0),
          )
    const mpChannel = EmbeddedChannel.of(msgpack.codec())
    try {
      random.feed(mpChannel, lengthFramed(mpBody))
      mpChannel.checkException()
    } catch (error) {
      expectCleanError(error)
    }

    const mpFrameChannel = EmbeddedChannel.of(msgpack.websocket())
    try {
      mpFrameChannel.writeInbound(
        new BinaryWebSocketFrame(ByteBuf.wrap(mpBody)),
      )
      mpFrameChannel.checkException()
    } catch (error) {
      expectCleanError(error)
    }
  }
})

test('fuzzes JsonProtocol, XmlProtocol and JsonField scanner against random and mutated inputs', (): void => {
  const random = new Random(0x2468ace0)
  const json = JsonProtocol.of({ maxFrameLength: 1024 })
    .add<CompactPacket>('compact', CompactPacket)
    .add<FuzzPacket>('fuzz', FuzzPacket)
  const xml = XmlProtocol.of({ maxFrameLength: 1024 })
    .add<CompactPacket>('compact', CompactPacket)
    .add<FuzzPacket>('fuzz', FuzzPacket)

  const sample = CompactPacket.of({
    room: -12,
    score: 3.5,
    mode: 'idle',
    text: 'hello',
    opt: 4,
    nums: [1, -2, 3],
    pos: Vec.of({ x: 0.5, y: -3 }),
  })
  const encoder = new TextEncoder()
  const jsonSeeds: readonly Uint8Array[] = [
    json.encode(sample) ?? new Uint8Array(0),
    encoder.encode(
      '{"type":"compact","room":1,"room":2,"score":0,"mode":"play","text":"a","nums":[],"pos":{"x":0,"y":0}}\n',
    ),
    encoder.encode(`${'{"a":'.repeat(80)}1${'}'.repeat(80)}\n`),
  ]
  const xmlSeeds: readonly Uint8Array[] = [
    xml.encode(sample) ?? new Uint8Array(0),
    encoder.encode(
      '<compact><room>1</room><score>2.5</score><mode>play</mode><text>a&amp;b</text><nums><item>1</item></nums><pos><x>1</x><y>2</y></pos></compact>\n',
    ),
    encoder.encode(`${'<a>'.repeat(80)}x${'</a>'.repeat(80)}\n`),
  ]

  for (let run = 0; run < iterations; run++) {
    const jsonBytes =
      run % 3 === 0
        ? random.bytes(200)
        : random.mutate(
            jsonSeeds[random.int(jsonSeeds.length)] ?? new Uint8Array(0),
          )
    const jsonLine = new Uint8Array(jsonBytes.length + 1)
    jsonLine.set(jsonBytes, 0)
    jsonLine[jsonBytes.length] = 0x0a

    const jsonChannel = EmbeddedChannel.of(json.codec())
    try {
      random.feed(jsonChannel, jsonLine)
      jsonChannel.checkException()
    } catch (error) {
      expectCleanError(error)
    }

    const jsonFrame = EmbeddedChannel.of(json.websocket())
    try {
      jsonFrame.writeInbound(new TextWebSocketFrame(ByteBuf.wrap(jsonBytes)))
      jsonFrame.checkException()
    } catch (error) {
      expectCleanError(error)
    }

    try {
      JsonField.scan(
        new TextDecoder().decode(jsonBytes),
        16,
        'Value is too deep',
      )
    } catch (error) {
      expectCleanError(error)
    }

    const xmlBytes =
      run % 3 === 0
        ? random.bytes(200)
        : random.mutate(
            xmlSeeds[random.int(xmlSeeds.length)] ?? new Uint8Array(0),
          )
    const xmlLine = new Uint8Array(xmlBytes.length + 1)
    xmlLine.set(xmlBytes, 0)
    xmlLine[xmlBytes.length] = 0x0a

    const xmlChannel = EmbeddedChannel.of(xml.codec())
    try {
      random.feed(xmlChannel, xmlLine)
      xmlChannel.checkException()
    } catch (error) {
      expectCleanError(error)
    }

    const xmlFrame = EmbeddedChannel.of(xml.websocket())
    try {
      xmlFrame.writeInbound(new TextWebSocketFrame(ByteBuf.wrap(xmlBytes)))
      xmlFrame.checkException()
    } catch (error) {
      expectCleanError(error)
    }
  }
})

test('round-trips randomly generated packets across Binary, MessagePack, JSON and XML', (): void => {
  const random = new Random(0xfeedface)
  const binary = BinaryProtocol.of({
    length: 4,
    opcode: 2,
    maxFrameLength: 4096,
  }).add<CompactPacket>(1, CompactPacket)
  const msgpack = MessagePackProtocol.of({
    maxFrameLength: 4096,
  }).add<CompactPacket>('compact', CompactPacket)
  const json = JsonProtocol.of({ maxFrameLength: 4096 }).add<CompactPacket>(
    'compact',
    CompactPacket,
  )
  const xml = XmlProtocol.of({ maxFrameLength: 4096 }).add<CompactPacket>(
    'compact',
    CompactPacket,
  )
  const alphabet = 'abcXYZ01239 -_.,:;"\'\\/<>&\t\n\r\u00e9\u2603'

  for (let run = 0; run < Math.min(iterations, 2000); run++) {
    const length = random.int(32)
    let text = ''
    for (let index = 0; index < length; index++) {
      text += alphabet[random.int(alphabet.length)] ?? 'a'
    }

    const numsLength = random.int(8)
    const nums: number[] = []
    for (let index = 0; index < numsLength; index++) {
      nums.push(random.int(65536) - 32768)
    }

    const floatView = new Float32Array([(random.int(20000) - 10000) / 100])
    const packet = CompactPacket.of({
      room: random.next() | 0,
      score: (random.int(200000) - 100000) / 100,
      mode: random.int(2) === 0 ? 'play' : 'idle',
      text,
      opt: random.int(2) === 0 ? null : random.int(65536),
      nums,
      pos: Vec.of({
        x: floatView[0] ?? 0,
        y: random.int(65536) - 32768,
      }),
    })

    for (const protocol of [binary, msgpack, json, xml]) {
      const encoded = protocol.encode(packet)
      expect<boolean>(encoded !== null).toBe(true)
      if (encoded === null) continue

      const channel = EmbeddedChannel.of(protocol.codec())
      random.feed(channel, encoded)
      channel.checkException()

      const decoded = channel.readInbound<CompactPacket>()
      expect<CompactPacket | null>(decoded).toEqual(packet)
    }
  }
})
