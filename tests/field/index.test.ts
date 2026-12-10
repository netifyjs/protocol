import { expect, test } from 'bun:test'

import { ByteBuf, Channel } from '@netifyjs/netify'

import {
  BinaryProtocol,
  Field,
  JsonProtocol,
  MessagePackProtocol,
  Packet,
  Session,
  XmlProtocol,
  type NestedField,
  type NumberField,
  type StandardResult,
  type StandardSchema,
  type TextField,
  type TupleField,
} from '../../src/index.ts'
import { Notes } from '../fixtures/tally/index.ts'
import { Wire } from '../fixtures/wire/index.ts'

/**
 * Anything that turns packets into bytes and back
 */
type Format = {
  /**
   * The packet's bytes, or null
   * @param packet what's being sent
   */
  encode(packet: unknown): Uint8Array | null

  /**
   * The next packet, or null
   * @param input bytes so far
   */
  decode(input: ByteBuf): object | null
}

/**
 * Walking somewhere
 * @class
 */
class Move extends Packet.of({
  kind: Field.literal<'move'>('move'),
  x: Field.int16(),
  y: Field.int16(),
}) {}

/**
 * Saying something
 * @class
 */
class Say extends Packet.of({
  kind: Field.literal<'say'>('say'),
  text: Field.string({ max: 64 }),
}) {}

/**
 * One player's turn, with a field of every new kind
 * @class
 */
class Turn extends Packet.of({
  cmds: Field.list<string | number>(
    Field.union<[TextField, NumberField]>([
      Field.string({ max: 32 }),
      Field.int32(),
    ]),
    { max: 16 },
  ),
  action: Field.union<[NestedField<Move>, NestedField<Say>]>([
    Field.packet<Move>(Move),
    Field.packet<Say>(Say),
  ]),
  at: Field.tuple<[NumberField, NumberField]>([
    Field.float64(),
    Field.float64(),
  ]),
  scores: Field.map<string, number>(Field.string({ max: 16 }), Field.uint32(), {
    max: 8,
  }),
  extra: Field.json({ depth: 3 }),
  version: Field.literal<2>(2),
}) {}

/**
 * Email addresses, checked the way a Standard Schema library does it
 */
const email: StandardSchema = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value: unknown): StandardResult =>
      typeof value === 'string' && value.includes('@')
        ? { value }
        : { issues: [{ message: 'Email is invalid' }] },
  },
}

/**
 * A signup with rules on single fields and across them
 * @class
 */
class Signup extends Packet.of(
  {
    low: Field.uint8().check((value: number): string | null =>
      value % 2 === 0 ? null : 'Number is odd',
    ),
    high: Field.uint8(),
    email: Field.string({ max: 64 }).check(email),
  },
  {
    check: (packet: {
      readonly low: number
      readonly high: number
    }): string | null =>
      packet.low <= packet.high ? null : 'Range is backwards',
  },
) {}

/**
 * Every format with both packets added
 */
const formats: readonly (readonly [string, Format])[] = [
  [
    'binary',
    BinaryProtocol.of({ length: 2, opcode: 1 })
      .add<Turn>(1, Turn)
      .add<Signup>(2, Signup),
  ],
  [
    'json',
    JsonProtocol.of().add<Turn>('turn', Turn).add<Signup>('signup', Signup),
  ],
  [
    'msgpack',
    MessagePackProtocol.of()
      .add<Turn>('turn', Turn)
      .add<Signup>('signup', Signup),
  ],
  [
    'xml',
    XmlProtocol.of().add<Turn>('turn', Turn).add<Signup>('signup', Signup),
  ],
]

/**
 * Encodes a packet and reads it straight back
 * @param format the wire format
 * @param packet what's being sent
 */
const trip = (format: Format, packet: object): object | null => {
  const bytes = format.encode(packet)
  if (bytes === null) throw new Error('Packet did not encode')

  return format.decode(ByteBuf.wrap(bytes))
}

/**
 * The message a call throws, or null
 * @param call what might throw
 */
const failure = (call: () => unknown): string | null => {
  try {
    call()
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }

  return null
}

test('carries unions, tuples, maps, literals and free JSON on every format', (): void => {
  const turns = [
    Turn.of({
      cmds: ['jump', 5, 'run', -40],
      action: Move.of({ kind: 'move', x: 3, y: -2 }),
      at: [1.5, -0.25],
      scores: new Map<string, number>([
        ['ada', 3],
        ['bo b', 0],
      ]),
      extra: {
        note: 'héllo <&>',
        tags: ['a', 'b'],
        ratio: 0.5,
        on: true,
        none: null,
      },
      version: 2,
    }),
    Turn.of({
      cmds: ['solo'],
      action: Say.of({ kind: 'say', text: '' }),
      at: [2, 3],
      scores: new Map<string, number>([['ada', 1]]),
      extra: [[]],
      version: 2,
    }),
    Turn.of({
      cmds: [],
      action: Say.of({ kind: 'say', text: 'gg' }),
      at: [0, 0],
      scores: new Map<string, number>(),
      extra: [1, 'two', [3]],
      version: 2,
    }),
  ]

  for (const [name, format] of formats) {
    for (const turn of turns) {
      expect<unknown>([name, trip(format, turn)]).toEqual([name, turn])
    }
  }
})

test('runs rules from functions, Standard Schema validators and whole packets', (): void => {
  const fine = Signup.of({ low: 2, high: 4, email: 'ada@example.com' })
  const broken = [
    [Signup.of({ low: 3, high: 4, email: 'ada@example.com' }), 'Number is odd'],
    [Signup.of({ low: 2, high: 4, email: 'ada' }), 'Email is invalid'],
    [
      Signup.of({ low: 4, high: 2, email: 'ada@example.com' }),
      'Range is backwards',
    ],
  ] as const

  for (const [name, format] of formats) {
    expect<unknown>([name, trip(format, fine)]).toEqual([name, fine])

    for (const [packet, reason] of broken) {
      expect<unknown>([
        name,
        failure((): unknown => format.encode(packet)),
      ]).toEqual([name, reason])
    }
  }

  const json = JsonProtocol.of().add<Signup>('signup', Signup)
  expect<string | null>(
    failure((): unknown =>
      json.message('{"type":"signup","low":6,"high":4,"email":"a@b"}'),
    ),
  ).toBe('Range is backwards')
  expect<boolean>(Field.uint8().accepts(3)).toBe(true)
})

test('refuses values that fit no member, tuple, map or JSON limit', (): void => {
  const json = JsonProtocol.of().add<Turn>('turn', Turn)
  const base = {
    type: 'turn',
    cmds: [],
    action: { kind: 'say', text: 'hi' },
    at: [0, 0],
    scores: {},
    extra: null,
    version: 2,
  }
  const cases: readonly (readonly [Record<string, unknown>, string])[] = [
    [{ cmds: [true] }, 'Value matches no member'],
    [{ action: { kind: 'fly', text: 'hi' } }, 'Value matches no member'],
    [{ at: [1] }, 'Tuple is invalid'],
    [{ scores: { ada: -1 } }, 'Number is out of range'],
    [{ extra: [[[[1]]]] }, 'Value is too deep'],
    [{ version: 3 }, 'Value is unexpected'],
  ]

  for (const [change, reason] of cases) {
    expect<string | null>(
      failure((): unknown =>
        json.message(JSON.stringify({ ...base, ...change })),
      ),
    ).toBe(reason)
  }

  expect<string | null>(
    failure((): unknown =>
      json.message(
        JSON.stringify(base).replace('"extra":null', '"extra":{"__proto__":1}'),
      ),
    ),
  ).toBe('Key is invalid')

  const binary = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Turn>(1, Turn)
  const bytes = binary.encode(
    Turn.of({
      cmds: [],
      action: Move.of({ kind: 'move', x: 1, y: 2 }),
      at: [0, 0],
      scores: new Map<string, number>(),
      extra: null,
      version: 2,
    }),
  )
  if (bytes === null) throw new Error('Packet did not encode')

  expect<number>(bytes.length).toBe(3 + 2 + 1 + 4 + 16 + 2 + 2 + 4)
  bytes[5] = 9
  expect<string | null>(
    failure((): unknown => binary.decode(ByteBuf.wrap(bytes))),
  ).toBe('Union is invalid')
})

test('refuses unions it cannot tell apart', (): void => {
  /**
   * A packet with no tag
   * @class
   */
  class Left extends Packet.of({ x: Field.int8() }) {}

  /**
   * Another packet with no tag
   * @class
   */
  class Right extends Packet.of({ y: Field.int8() }) {}

  /**
   * Two untagged packets in one union
   * @class
   */
  class Either extends Packet.of({
    side: Field.union<[NestedField<Left>, NestedField<Right>]>([
      Field.packet<Left>(Left),
      Field.packet<Right>(Right),
    ]),
  }) {}

  expect<string | null>(
    failure((): unknown => JsonProtocol.of().add<Either>('either', Either)),
  ).toBe('Union is ambiguous')
  expect<unknown>(
    trip(
      BinaryProtocol.of({ length: 2, opcode: 1 }).add<Either>(1, Either),
      Either.of({ side: Right.of({ y: 4 }) }),
    ),
  ).toEqual(Either.of({ side: Right.of({ y: 4 }) }))
  expect<string | null>(
    failure((): unknown =>
      Field.union<[TextField, ReturnType<typeof Field.optional<number>>]>([
        Field.string(),
        Field.optional<number>(Field.int8()),
      ]),
    ),
  ).toBe('Union member is optional')
})

/**
 * A player's profile, with a date sent as a number and fields that fall back
 * @class
 */
class Profile extends Packet.of({
  name: Field.string({ max: 16 }),
  seen: Field.transform<number, Date>(Field.float64(), {
    decode: (wire: number): Date => new Date(wire),
    encode: (value: Date): number => value.getTime(),
  }),
  level: Field.default<number>(Field.uint8({ max: 99 }), 1),
  tags: Field.default<readonly string[]>(
    Field.list<string>(Field.string({ max: 8 }), { max: 4 }),
    [],
  ),
}) {}

test('turns transformed fields both ways and fills in defaults', (): void => {
  const fresh = Profile.of({ name: 'ada', seen: new Date(86_400_000) })
  const full = Profile.of({
    name: 'bo',
    seen: new Date(0),
    level: 40,
    tags: ['mod'],
  })

  expect<unknown>([fresh.level, fresh.tags]).toEqual([1, []])
  ;(fresh.tags as string[]).push('leak')
  expect<readonly string[]>(
    Profile.of({ name: 'cy', seen: new Date(0) }).tags,
  ).toEqual([])

  const protocols: readonly (readonly [string, Format])[] = [
    [
      'binary',
      BinaryProtocol.of({ length: 2, opcode: 1 }).add<Profile>(1, Profile),
    ],
    ['json', JsonProtocol.of().add<Profile>('profile', Profile)],
    ['msgpack', MessagePackProtocol.of().add<Profile>('profile', Profile)],
    ['xml', XmlProtocol.of().add<Profile>('profile', Profile)],
  ]

  for (const [name, format] of protocols) {
    for (const profile of [fresh, full]) {
      expect<unknown>([name, trip(format, profile)]).toEqual([name, profile])
    }
  }

  const json = JsonProtocol.of().add<Profile>('profile', Profile)
  expect<unknown>(
    json.message('{"type":"profile","name":"cy","seen":5}'),
  ).toEqual(Profile.of({ name: 'cy', seen: new Date(5) }))
  expect<string | null>(
    failure((): unknown =>
      json.message('{"type":"profile","name":"cy","seen":5,"level":100}'),
    ),
  ).toBe('Number is out of range')
  expect<string | null>(
    failure((): unknown =>
      json.encode(Profile.of({ name: 'cy', seen: new Date(Number.NaN) })),
    ),
  ).toBe('Number is not finite')
  expect<string | null>(
    failure((): unknown =>
      json.message('{"type":"profile","name":"cy","seen":1e300}'),
    ),
  ).toBe('Field is invalid')

  const strict = Field.transform<string, bigint>(Field.string({ max: 20 }), {
    decode: (wire: string): bigint => BigInt(wire),
    encode: (value: bigint): string => value.toString(),
  })

  /**
   * A balance sent as decimal text
   * @class
   */
  class Wallet extends Packet.of({ balance: strict }) {}

  expect<string | null>(
    failure((): unknown =>
      JsonProtocol.of()
        .add<Wallet>('wallet', Wallet)
        .message('{"type":"wallet","balance":"lots"}'),
    ),
  ).toBe('Field is invalid')
  expect<string | null>(
    failure((): unknown => Field.default<number>(Field.uint8(), 300)),
  ).toBe('Default is invalid')
  expect<string | null>(
    failure((): unknown =>
      Field.union<[TextField, ReturnType<typeof Field.default<number>>]>([
        Field.string(),
        Field.default<number>(Field.int8(), 0),
      ]),
    ),
  ).toBe('Union member has a default')
})

test('refuses lists of nothing and reads names every object inherits', (): void => {
  /**
   * A list whose items take no bytes
   * @class
   */
  class Empty extends Packet.of({
    items: Field.list<1>(Field.literal<1>(1)),
  }) {}

  /**
   * A packet with a field named like an Object method
   * @class
   */
  class Named extends Packet.of({
    id: Field.uint8(),
    toString: Field.optional<string>(Field.string()),
  }) {}

  expect<string | null>(
    failure((): unknown =>
      BinaryProtocol.of({ length: 2, opcode: 1 }).add<Empty>(1, Empty),
    ),
  ).toBe('List items take no bytes')
  expect<unknown>(
    JsonProtocol.of()
      .add<Named>('named', Named)
      .message('{"type":"named","id":1}'),
  ).toEqual(Named.of({ id: 1, toString: null }))
})

test('refuses custom list items that read nothing and validators that are async', async (): Promise<void> => {
  const nothing = Field.custom<number>({
    refusal: (): string | null => null,
    read: (): number => 0,
    write: (): void => undefined,
  })

  /**
   * A list of a custom field that reads no bytes
   * @class
   */
  class Hollow extends Packet.of({ items: Field.list<number>(nothing) }) {}

  const binary = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Hollow>(
    1,
    Hollow,
  )
  expect<string | null>(
    failure((): unknown =>
      binary.decode(ByteBuf.wrap(new Uint8Array([0, 4, 1, 0, 1, 9]))),
    ),
  ).toBe('List item is empty')

  const later: StandardSchema = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: (): Promise<StandardResult> =>
        Promise.reject(new Error('Too late')),
    },
  }
  expect<string | null>(
    failure((): unknown => Field.string().check(later).accepts('x')),
  ).toBe('Check is async')
  await Bun.sleep(1)
})

test('packs quantised floats into fixed widths across all four formats', (): void => {
  /**
   * Coordinates packed at 8, 12 and 20 bit precision
   * @class
   */
  class Pose extends Packet.of({
    yaw: Field.quantized({
      /**
       * Minimum angle
       */
      min: 0,
      /**
       * Maximum angle
       */
      max: 360,
      /**
       * Eight bit precision
       */
      bits: 8,
    }),
    pitch: Field.quantized({
      /**
       * Minimum pitch
       */
      min: -90,
      /**
       * Maximum pitch
       */
      max: 90,
      /**
       * Twelve bit precision
       */
      bits: 12,
    }),
    x: Field.quantized({
      /**
       * Minimum position
       */
      min: -1024,
      /**
       * Maximum position
       */
      max: 1024,
      /**
       * Twenty bit precision
       */
      bits: 20,
    }),
  }) {}

  const binary = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Pose>(1, Pose)
  const msgpack = MessagePackProtocol.of().add<Pose>('pose', Pose)
  const json = JsonProtocol.of().add<Pose>('pose', Pose)
  const xml = XmlProtocol.of().add<Pose>('pose', Pose)

  const input = Pose.of({ yaw: 180.5, pitch: -120, x: 512.125 })
  const encodedBinary = binary.encode(input)
  if (encodedBinary === null) throw new Error('Packet did not encode')

  expect<number>(encodedBinary.length).toBe(2 + 1 + 1 + 2 + 4)

  const expected = binary.decode(ByteBuf.wrap(encodedBinary)) as Pose
  expect<number>(expected.pitch).toBe(-90)
  expect<number>(Math.abs(expected.yaw - 180.5)).toBeLessThan(2)
  expect<number>(Math.abs(expected.x - 512.125)).toBeLessThan(0.01)

  for (const format of [msgpack, json, xml]) {
    expect<unknown>(trip(format, input)).toEqual(expected)
  }

  expect<unknown>(
    json.decode(
      ByteBuf.wrap(
        new TextEncoder().encode(
          '{"type":"pose","yaw":999,"pitch":-999,"x":9999}\n',
        ),
      ),
    ),
  ).toEqual(Pose.of({ yaw: 360, pitch: -90, x: 1024 }))

  const overflowStep = encodedBinary.slice()
  overflowStep[4] = 0xff
  overflowStep[5] = 0xff
  expect<string | null>(
    failure((): unknown => binary.decode(ByteBuf.wrap(overflowStep))),
  ).toBe('Number is out of range')

  expect<string | null>(
    failure((): unknown =>
      binary.encode(Pose.of({ yaw: Number.NaN, pitch: 0, x: 0 })),
    ),
  ).toBe('Number is not finite')

  expect<string | null>(
    failure((): unknown =>
      Field.quantized({
        /**
         * Invalid empty range min
         */
        min: 10,
        /**
         * Invalid empty range max
         */
        max: 10,
        /**
         * Eight bit precision
         */
        bits: 8,
      }),
    ),
  ).toBe('Range is empty')

  expect<string | null>(
    failure((): unknown =>
      Field.quantized({
        /**
         * Zero lower bound
         */
        min: 0,
        /**
         * Subnormal upper bound that underflows step to zero
         */
        max: 1e-315,
        /**
         * Thirty-two bit precision
         */
        bits: 32,
      }),
    ),
  ).toBe('Range is too small')
})

test('round-trips nested tuples across all formats and rolls back direct staging errors', async (): Promise<void> => {
  const pair = (): TupleField<readonly [string, number]> =>
    Field.tuple<[TextField, NumberField]>([
      Field.string({ max: 12 }),
      Field.int16(),
    ])

  /**
   * Nested packet holding a tuple
   * @class
   */
  class Box extends Packet.of({
    bounds: pair(),
  }) {}

  /**
   * Packet placing tuples inside optional, list, map and nested fields
   * @class
   */
  class Layout extends Packet.of({
    opt: Field.optional<readonly [string, number]>(pair()),
    list: Field.list<readonly [string, number]>(pair(), { max: 8 }),
    table: Field.map<string, readonly [string, number]>(
      Field.string({ max: 8 }),
      pair(),
      { max: 8 },
    ),
    box: Field.packet<Box>(Box),
    side: Field.choice<'left' | 'right'>(['left', 'right']),
  }) {}

  const full = Layout.of({
    opt: ['head', -4],
    list: [
      ['a', 1],
      ['b', 2],
    ],
    table: new Map<string, readonly [string, number]>([
      ['k1', ['v1', 10]],
      ['k2', ['v2', -20]],
    ]),
    box: Box.of({ bounds: ['box', 7] }),
    side: 'right',
  })
  const sparse = Layout.of({
    opt: null,
    list: [],
    table: new Map<string, readonly [string, number]>(),
    box: Box.of({ bounds: ['zero', 0] }),
    side: 'left',
  })

  const binary = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Layout>(
    1,
    Layout,
  )
  const msgpack = MessagePackProtocol.of().add<Layout>('layout', Layout)
  const json = JsonProtocol.of().add<Layout>('layout', Layout)
  const xml = XmlProtocol.of().add<Layout>('layout', Layout)

  for (const [name, format] of [
    ['binary', binary],
    ['msgpack', msgpack],
    ['json', json],
    ['xml', xml],
  ] as const) {
    for (const value of [full, sparse]) {
      expect<unknown>([name, trip(format, value)]).toEqual([name, value])
    }
  }

  const caught: unknown[] = []
  const wire = new Wire()
  const sender = new Channel(wire, {
    /**
     * Keeps test output quiet
     */
    logger: new Notes(),
  })
  sender.pipeline
    .addLast<ReturnType<BinaryProtocol['codec']>>('codec', binary.codec())
    .addLast<{
      /**
       * Records direct encoding errors
       * @param _context unused context
       * @param error failure raised on encode
       */
      exceptionCaught(_context: unknown, error: unknown): void
    }>('catcher', {
      /**
       * Records direct encoding errors
       * @param _context unused context
       * @param error failure raised on encode
       */
      exceptionCaught: (_context: unknown, error: unknown): void => {
        caught.push(error)
      },
    })
  sender.activate()
  const session = Session.of<unknown>(sender)
  const bad = Object.assign(Object.create(Layout.prototype) as object, {
    opt: full.opt,
    list: [['a', 1], ['ok', 99_999] as unknown],
    table: full.table,
    box: full.box,
    side: full.side,
  })
  session.send(bad)
  await sender.flushed()
  expect<number>(caught.length).toBe(1)
  expect<number>(wire.bytes.length).toBe(0)

  session.send(full)
  await sender.flushed()
  expect<number>(wire.bytes.length).toBeGreaterThan(0)
  expect<unknown>(binary.decode(ByteBuf.wrap(wire.bytes))).toEqual(full)
})

test('preserves rules on flattened unions and encodes variable transforms once on direct writes', (): void => {
  const inner = Field.union<[NumberField, TextField]>([
    Field.uint8(),
    Field.string({ max: 8 }),
  ]).check((value: number | string): string | null =>
    value === 0 || value === 'bad' ? 'Rule refused' : null,
  )
  const outer = Field.union<[typeof inner, ReturnType<typeof Field.boolean>]>([
    inner,
    Field.boolean(),
  ])

  /**
   * Packet using a flattened union with inner rules
   * @class
   */
  class Tagged extends Packet.of({ value: outer }) {}

  const binary = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Tagged>(
    1,
    Tagged,
  )
  const json = JsonProtocol.of().add<Tagged>('tagged', Tagged)
  const msgpack = MessagePackProtocol.of().add<Tagged>('tagged', Tagged)
  const xml = XmlProtocol.of().add<Tagged>('tagged', Tagged)

  for (const format of [binary, json, msgpack, xml]) {
    expect<unknown>(trip(format, Tagged.of({ value: 5 }))).toEqual(
      Tagged.of({ value: 5 }),
    )
    expect<unknown>(trip(format, Tagged.of({ value: true }))).toEqual(
      Tagged.of({ value: true }),
    )
    expect<string | null>(
      failure((): unknown => format.encode(Tagged.of({ value: 0 }))),
    ).toBe('Value matches no member')
    expect<string | null>(
      failure((): unknown => format.encode(Tagged.of({ value: 'bad' }))),
    ).toBe('Value matches no member')
  }

  expect<string | null>(
    failure((): unknown => json.message('{"type":"tagged","value":0}')),
  ).toBe('Value matches no member')
  expect<string | null>(
    failure((): unknown =>
      binary.decode(ByteBuf.wrap(new Uint8Array([0, 3, 1, 0, 0]))),
    ),
  ).toBe('Rule refused')

  let encodes = 0
  const label = Field.transform<string, { readonly name: string }>(
    Field.string({ max: 16 }),
    {
      decode: (wire: string): { readonly name: string } => ({ name: wire }),
      encode: (value: { readonly name: string }): string => {
        encodes += 1
        return value.name
      },
    },
  )

  /**
   * Packet holding a variable-length transformed field
   * @class
   */
  class Named extends Packet.of({ label }) {}

  const direct = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Named>(
    1,
    Named,
  )
  const holder = { name: 'ada' }
  const packet = Named.of({ label: holder })
  const room = direct.measure(packet)
  const target = new Uint8Array(room)
  const written = direct.write(packet, target, 0)
  expect<number>(encodes).toBe(1)
  expect<unknown>(
    direct.decode(ByteBuf.wrap(target.subarray(0, written))),
  ).toEqual(packet)

  direct.measure(packet)
  holder.name = 'grace'
  const fresh = direct.encode(packet)
  expect<unknown>(
    direct.decode(ByteBuf.wrap(fresh ?? new Uint8Array())),
  ).toEqual(Named.of({ label: { name: 'grace' } }))
})
