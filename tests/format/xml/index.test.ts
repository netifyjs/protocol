import { expect, test } from 'bun:test'
import { ByteBuf, EmbeddedChannel } from '@netifyjs/netify'

import {
  Field,
  Packet,
  Schema,
  Session,
  XmlProtocol,
} from '../../../src/index.ts'
import { TreeFields } from '../../../src/format/tree/index.ts'
import { XmlReadCompiler } from '../../../src/format/xml/reader/compiler/index.ts'
import { XmlShape } from '../../../src/format/xml/shape/index.ts'
import {
  Chat,
  Sample,
  joined,
  sample,
  serve,
  trickle,
} from '../../fixtures/packets/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'

/**
 * Both packets by element name, null ended
 * @param role which end it speaks for
 */
const game = (role: 'server' | 'client'): XmlProtocol =>
  XmlProtocol.of({ maxFrameLength: 1024, role })
    .add<Chat>('chat', Chat)
    .add<Sample>('sample', Sample)

test('reads documents split across reads, however they’re laid out', async (): Promise<void> => {
  const client = game('client')
  const notes = new Notes()
  const { channel, wire } = serve(game('server').codec(), notes)
  const pretty =
    '<?xml version="1.0"?>\n<chat>\n  <room>7</room>\n  <text><![CDATA[h]]>&#105;</text>\n</chat>\0'

  await trickle(
    channel,
    joined(new TextEncoder().encode(pretty), client.encode(sample)),
    7,
  )

  const replies = ByteBuf.wrap(wire.bytes)

  expect<string>(
    new TextDecoder().decode(wire.bytes).split('\0')[0] ?? '',
  ).toBe('<chat><room>7</room><text>HI</text></chat>')
  expect<unknown>(client.decode(replies)).toEqual(
    Chat.of({ room: 7, text: 'HI' }),
  )
  expect<unknown>(client.decode(replies)).toEqual(sample)
  expect<string[]>(notes.warnings).toEqual([])
})

test('hangs up on documents it shouldn’t take', async (): Promise<void> => {
  const cases: [string, string][] = [
    [
      '<!DOCTYPE chat [<!ENTITY a "a">]><chat><room>7</room><text>&a;</text></chat>',
      'Doctype is not allowed',
    ],
    ['<chat><room>7</room><text>x</text>', 'XML is invalid'],
    ['<chat room="7"><text>x</text></chat>', 'Attribute is unknown'],
    ['<chat><room a="1">7</room><text>x</text></chat>', 'Attribute is unknown'],
    ['<chat>hi<room>7</room><text>x</text></chat>', 'Text is unexpected'],
    ['<chat><room>7</room></chat>', 'Field is missing'],
    [
      '<chat><room>7</room><room>8</room><text>x</text></chat>',
      'Field is repeated',
    ],
    ['<chat><room>7</room><text>x</text><x/></chat>', 'Field is unknown'],
    ['<chat><room><b>7</b></room><text>x</text></chat>', 'Field is invalid'],
    ['<chat><room>seven</room><text>x</text></chat>', 'Number is invalid'],
    ['<chat><room>7</room><text>x</text></chat><chat/>', 'XML is invalid'],
    ['<nope/>', 'Packet is unknown'],
  ]

  for (const [document, reason] of cases) {
    const notes = new Notes()
    const { channel } = serve(game('server').codec(), notes)

    channel.receiveBytes(new TextEncoder().encode(`${document}\0`))
    await channel.closed

    expect<string>(notes.warnings.join()).toContain(reason)
  }
})

test('refuses names and text XML can’t carry', (): void => {
  const xml = game('server')

  expect((): XmlProtocol => xml.add('1chat', Chat)).toThrow('Name is invalid')
  expect((): XmlProtocol => xml.add('xmlchat', Chat)).toThrow('Name is invalid')
  expect((): XmlProtocol =>
    xml.add('spaced', Packet.of({ 'a b': Field.uint8() })),
  ).toThrow('Field name is invalid')
  expect((): Uint8Array | null =>
    xml.encode(Chat.of({ room: 1, text: 'bell \u0007' })),
  ).toThrow('Text has characters XML cannot hold')
})

test('compiles extended XML fields and rejects deep XML and bad JSON fields', (): void => {
  /**
   * Inner coordinates
   * @class
   */
  class Inner extends Packet.of({
    dx: Field.int16(),
    note: Field.optional<string>(Field.string({ max: 16 })),
  }) {}

  /**
   * Packet exercising compiled XML byte paths
   * @class
   */
  class Detailed extends Packet.of({
    signed: Field.int32(),
    ratio: Field.float64(),
    mode: Field.choice<'red' | 'blue'>(['red', 'blue']),
    opt: Field.optional<number>(Field.uint32()),
    items: Field.list<number>(Field.int16(), { max: 8 }),
    inner: Field.packet<Inner>(Inner),
  }) {}

  /**
   * Holds a free-form JSON payload inside XML
   * @class
   */
  class Wrap extends Packet.of({ data: Field.json({ depth: 2 }) }) {}

  const protocol = XmlProtocol.of({ maxFrameLength: 4096 })
    .add<Detailed>('detailed', Detailed)
    .add<Wrap>('wrap', Wrap)
  const packet = Detailed.of({
    signed: -54321,
    ratio: 2.25,
    mode: 'blue',
    opt: null,
    items: [-3, 0, 1234],
    inner: Inner.of({ dx: -9, note: 'hi' }),
  })
  const wire = protocol.encode(packet) ?? new Uint8Array()
  expect<unknown>(protocol.decode(ByteBuf.wrap(wire))).toEqual(packet)

  const body = protocol.encodeBody(packet) ?? new Uint8Array()
  expect<unknown>(protocol.decodeBytes(body, 0, body.length)).toEqual(packet)

  const deepXml = `${'<a>'.repeat(260)}${'</a>'.repeat(260)}`
  expect<() => unknown>((): unknown => protocol.message(deepXml)).toThrow(
    'Packet is too deep',
  )
  expect<() => unknown>((): unknown =>
    protocol.message('<wrap><data>{"a":1,"a":2}</data></wrap>'),
  ).toThrow('Field is duplicated')
  expect<() => unknown>((): unknown =>
    protocol.message('<wrap><data>[[[1]]]</data></wrap>'),
  ).toThrow('Value is too deep')

  /**
   * Packet carrying a 25-char float64, quantised float and medium ASCII text
   * @class
   */
  class Precise extends Packet.of({
    value: Field.float64(),
    quant: Field.quantized({
      /**
       * Lower bound
       */
      min: -1,
      /**
       * Upper bound
       */
      max: 1,
      /**
       * Sixteen bit precision
       */
      bits: 16,
    }),
    text: Field.string({ max: 300 }),
  }) {}

  const preciseProtocol = XmlProtocol.of().add<Precise>('precise', Precise)
  const sender = EmbeddedChannel.of(preciseProtocol.codec())
  const receiver = EmbeddedChannel.of(preciseProtocol.codec())
  const input = Precise.of({
    value: -0.0000012345678901234567,
    quant: -0.0000012345678901234567,
    text: 'b'.repeat(120),
  })
  Session.of<unknown>(sender).send(input)
  const staged = sender.readOutbound()
  expect<boolean>(staged !== null).toBe(true)
  if (staged !== null) receiver.writeInbound(staged)

  const received = receiver.readInbound<Precise>()
  expect<number | undefined>(received?.value).toBe(-0.0000012345678901234567)
  expect<string | undefined>(received?.text).toBe('b'.repeat(120))

  const escaped = Precise.of({
    value: 2.5,
    quant: -0.25,
    text: 'a < b & c > d 🎉',
  })
  const originalEncode = preciseProtocol.encode.bind(preciseProtocol)
  let fallbackEncodes = 0
  preciseProtocol.encode = (packet: unknown): Uint8Array | null => {
    fallbackEncodes += 1
    return originalEncode(packet)
  }

  Session.of<unknown>(sender).send(escaped)
  expect<number>(fallbackEncodes).toBe(0)
  preciseProtocol.encode = originalEncode

  for (;;) {
    const chunk = sender.readOutbound()
    if (chunk === null) break
    if (chunk.length > 0) receiver.writeInbound(chunk)
  }

  const decodedEscaped = receiver.readInbound<Precise>()
  expect<string | undefined>(decodedEscaped?.text).toBe(escaped.text)

  Object.defineProperty(Object.prototype, '__netifyXmlProtoKey', {
    value: 'polluted',
    enumerable: true,
    configurable: true,
  })
  try {
    expect<string>(XmlShape.write('root', { keep: 'ok' })).toBe(
      '<root><keep>ok</keep></root>',
    )
  } finally {
    delete (Object.prototype as Record<string, unknown>)['__netifyXmlProtoKey']
  }
})

test('caps huge bigint strings and enforces container nesting depth in XML byte readers', (): void => {
  /**
   * Packet with a 64-bit integer field
   * @class
   */
  class Counter extends Packet.of({ value: Field.int64() }) {}

  const counterProtocol = XmlProtocol.of({
    /**
     * Allow a large frame to exercise the digit cap directly
     */
    maxFrameLength: 100_000,
  }).add<Counter>('counter', Counter)
  const hugeBytes = new TextEncoder().encode(
    `<counter><value>${'9'.repeat(60_000)}</value></counter>`,
  )
  expect<() => object>((): object =>
    counterProtocol.decodeBytes(hugeBytes, 0, hugeBytes.length),
  ).toThrow('Number is invalid')

  /**
   * Recursive node holding nested children in a list
   * @class
   */
  class ListNode {
    /**
     * Wire schema populated below for recursion
     */
    public static schema: Schema = Schema.of({})

    /**
     * Child nodes
     */
    public readonly children: readonly ListNode[]

    /**
     * @param children child nodes
     */
    public constructor(children: readonly ListNode[]) {
      this.children = children
    }

    /**
     * Builds a node from decoded fields
     * @param values decoded fields
     */
    public static from(values: Readonly<Record<string, unknown>>): ListNode {
      return new ListNode(
        (values['children'] as readonly ListNode[] | undefined) ?? [],
      )
    }
  }
  ListNode.schema = Schema.of({
    children: Field.list<ListNode>(Field.packet<ListNode>(ListNode)),
  })

  /**
   * Recursive node holding nested children in a map
   * @class
   */
  class MapNode {
    /**
     * Wire schema populated below for recursion
     */
    public static schema: Schema = Schema.of({})

    /**
     * Named child nodes
     */
    public readonly entries: ReadonlyMap<string, MapNode>

    /**
     * @param entries named child nodes
     */
    public constructor(entries: ReadonlyMap<string, MapNode>) {
      this.entries = entries
    }

    /**
     * Builds a node from decoded fields
     * @param values decoded fields
     */
    public static from(values: Readonly<Record<string, unknown>>): MapNode {
      return new MapNode(
        (values['entries'] as ReadonlyMap<string, MapNode> | undefined) ??
          new Map<string, MapNode>(),
      )
    }
  }
  MapNode.schema = Schema.of({
    entries: Field.map<string, MapNode>(
      Field.string({ max: 8 }),
      Field.packet<MapNode>(MapNode),
    ),
  })

  const deepProtocol = XmlProtocol.of({
    /**
     * Allow large frames to test depth rejection directly
     */
    maxFrameLength: 100_000,
  })
    .add<ListNode>('list', ListNode)
    .add<MapNode>('map', MapNode)

  let listXml = '<children></children>'
  for (let index = 0; index < 140; index++) {
    listXml = `<children><item>${listXml}</item></children>`
  }

  const deepList = new TextEncoder().encode(`<list>${listXml}</list>`)
  expect<() => object>((): object =>
    deepProtocol.decodeBytes(deepList, 0, deepList.length),
  ).toThrow('Packet is too deep')

  let mapXml = '<entries></entries>'
  for (let index = 0; index < 90; index++) {
    mapXml = `<entries><item><item>k</item><item>${mapXml}</item></item></entries>`
  }

  const deepMap = new TextEncoder().encode(`<map>${mapXml}</map>`)
  expect<() => object>((): object =>
    deepProtocol.decodeBytes(deepMap, 0, deepMap.length),
  ).toThrow('Packet is too deep')
})

test('decodes 16-digit safe integers on the XML byte reader fast path', (): void => {
  /**
   * Packet holding 16-digit safe integer values
   * @class
   */
  class SafeIntegerPacket extends Packet.of({
    /**
     * Signed safe integer
     */
    signed: Field.varint(),
    /**
     * Unsigned safe integer
     */
    unsigned: Field.varuint(),
  }) {}

  const protocol = XmlProtocol.of({
    /**
     * Frame size limit
     */
    maxFrameLength: 1024,
  }).add<SafeIntegerPacket>('safe', SafeIntegerPacket)
  const fastReader = XmlReadCompiler.compile<SafeIntegerPacket>(
    'safe',
    SafeIntegerPacket,
    new TreeFields({ text: true, bigints: false, bytes: false }),
  )

  const encoder = new TextEncoder()
  const maxSafe = 9_007_199_254_740_991
  const minSafe = -9_007_199_254_740_991
  const openTagLength = '<safe>'.length

  const validXml = `<safe><signed>${String(minSafe)}</signed><unsigned>${String(maxSafe)}</unsigned></safe>`
  const validBytes = encoder.encode(validXml)

  const fastDecoded = fastReader(
    validBytes,
    openTagLength,
    validBytes.length,
  ) as SafeIntegerPacket | null
  expect<boolean>(fastDecoded !== null).toBe(true)
  expect<number | undefined>(fastDecoded?.signed).toBe(minSafe)
  expect<number | undefined>(fastDecoded?.unsigned).toBe(maxSafe)

  const roundTrip = protocol.decodeBytes(
    validBytes,
    0,
    validBytes.length,
  ) as SafeIntegerPacket
  expect<number>(roundTrip.signed).toBe(minSafe)
  expect<number>(roundTrip.unsigned).toBe(maxSafe)

  const overflowCases = [
    '<safe><signed>9007199254740992</signed><unsigned>1</unsigned></safe>',
    '<safe><signed>-9007199254740992</signed><unsigned>1</unsigned></safe>',
    '<safe><signed>1</signed><unsigned>9007199254740992</unsigned></safe>',
  ]
  for (const payload of overflowCases) {
    const bytes = encoder.encode(payload)
    expect<unknown>(fastReader(bytes, openTagLength, bytes.length)).toBeNull()
    expect<() => object>((): object =>
      protocol.decodeBytes(bytes, 0, bytes.length),
    ).toThrow()
  }
})

test('marks null inside containers and keeps user text apart from it', (): void => {
  /**
   * Nulls in every place that needs the marker
   * @class
   */
  class Gaps extends Packet.of({
    names: Field.list(Field.optional<string>(Field.string())),
    lives: Field.default<number | null>(Field.optional(Field.uint8()), 3),
    title: Field.optional<string>(Field.string()),
  }) {}

  const xml = XmlProtocol.of().add('gaps', Gaps)
  const packet = Gaps.of({
    names: [null, '', 'nil="true"'],
    lives: null,
    title: null,
  })
  const text =
    '<gaps><names><item nil="true"></item><item></item><item>nil="true"</item></names><lives nil="true"></lives></gaps>\0'
  const read = (document: string): object | null =>
    xml.decode(ByteBuf.wrap(new TextEncoder().encode(document)))

  expect<string>(
    new TextDecoder().decode(xml.encode(packet) ?? undefined),
  ).toBe(text)
  expect<unknown>(read(text)).toEqual(packet)
  expect((): object | null =>
    read('<gaps><names nil="true"></names></gaps>\0'),
  ).toThrow('Attribute is unknown')
  expect((): object | null =>
    read('<gaps><names><item nil="no"></item></names></gaps>\0'),
  ).toThrow('Attribute is unknown')
})

test('reads long text the same on both sides of the native scan', (): void => {
  /**
   * Room for a lot of text
   * @class
   */
  class Story extends Packet.of({ text: Field.string() }) {}

  const xml = XmlProtocol.of().add('story', Story)
  const read = (text: string): unknown =>
    xml.decode(
      ByteBuf.wrap(
        new TextEncoder().encode(`<story><text>${text}</text></story>\0`),
      ),
    )

  for (const size of [127, 128, 129, 600]) {
    const plain = 'b'.repeat(size)

    expect<unknown>(read(plain)).toEqual(Story.of({ text: plain }))
    expect<unknown>(read(`${plain}é`)).toEqual(Story.of({ text: `${plain}é` }))
    expect<unknown>(read(`${plain}&amp;`)).toEqual(
      Story.of({ text: `${plain}&` }),
    )
    expect<() => unknown>((): unknown => read(`${plain}\u0001`)).toThrow(
      'XML is invalid',
    )
  }
})
