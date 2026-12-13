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
  type FieldType,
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

test('round-trips uuid, flags, set, date, fixed bytes, linear text guards, discriminated unions and fluent modifiers across all formats', (): void => {
  /**
   * Join event variant
   * @class
   */
  class JoinEvent extends Packet.of({
    room: Field.string({ min: 1, max: 16, format: 'alphanumeric' }),
  }) {}

  /**
   * Kick event variant
   * @class
   */
  class KickEvent extends Packet.of({
    code: Field.uint16(),
    reason: Field.string({ max: 32, ascii: true, noControl: true }),
  }) {}

  const minDate = new Date('1960-01-01T00:00:00.000Z')
  const maxDate = new Date('2100-01-01T00:00:00.000Z')

  /**
   * Packet exercising every new field type and fluent modifier
   * @class
   */
  class FullRecord extends Packet.of({
    id: Field.uuid(),
    flags: Field.flags(['jump', 'crouch', 'fire']),
    wideFlags: Field.flags([
      'f0',
      'f1',
      'f2',
      'f3',
      'f4',
      'f5',
      'f6',
      'f7',
      'f8',
    ]),
    roles: Field.set<string>(Field.choice(['mod', 'vip', 'dev']), {
      min: 1,
      max: 3,
    }),
    created: Field.date({ min: minDate, max: maxDate }),
    digest: Field.bytes({ length: 4 }),
    tail: Field.uint16(),
    email: Field.string({ format: 'email' }),
    site: Field.string({ format: 'url' }),
    addr: Field.string({ format: 'ip' }),
    hex: Field.string({ format: 'hex' }),
    note: Field.string({ max: 16, noControl: true }).optional(),
    retries: Field.uint8({ max: 10 }).default(2),
    tagged: Field.uint16().transform<string>({
      decode: (wire: number): string => `n:${String(wire)}`,
      encode: (value: string): number => Number(value.slice(2)),
    }),
    peers: Field.map<string, number>(Field.uuid(), Field.uint16(), { max: 4 }),
    event: Field.discriminated('kind', { join: JoinEvent, kick: KickEvent }),
  }) {}

  const uuid = '550e8400-e29b-41d4-a716-446655440000'
  const peerUuid = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
  const sample = FullRecord.of({
    id: uuid,
    flags: { jump: true, crouch: false, fire: true },
    wideFlags: {
      f0: true,
      f1: false,
      f2: false,
      f3: false,
      f4: false,
      f5: false,
      f6: false,
      f7: false,
      f8: true,
    },
    roles: new Set<string>(['vip', 'dev']),
    created: new Date('1969-07-20T20:17:40.000Z'),
    digest: Uint8Array.of(0xde, 0xad, 0xbe, 0xef),
    tail: 9001,
    email: 'ada.lovelace@example.com',
    site: 'https://netifyjs.dev/docs',
    addr: '2001:db8::1',
    hex: 'deadBEEF01',
    note: 'clean',
    retries: 2,
    tagged: 'n:42',
    peers: new Map<string, number>([[peerUuid, 7]]),
    event: KickEvent.of({ code: 403, reason: 'idle' }),
  })

  const protocols: readonly (readonly [string, Format])[] = [
    [
      'binary-be',
      BinaryProtocol.of({ length: 2, opcode: 1 }).add<FullRecord>(
        1,
        FullRecord,
      ),
    ],
    [
      'binary-le',
      BinaryProtocol.of({
        length: 2,
        opcode: 1,
        endian: 'little',
      }).add<FullRecord>(1, FullRecord),
    ],
    ['msgpack', MessagePackProtocol.of().add<FullRecord>('rec', FullRecord)],
    ['json', JsonProtocol.of().add<FullRecord>('rec', FullRecord)],
    ['xml', XmlProtocol.of().add<FullRecord>('rec', FullRecord)],
  ]

  for (const [name, format] of protocols) {
    expect<unknown>([name, trip(format, sample)]).toEqual([name, sample])
  }

  /**
   * Compact binary packet verifying exact fixed wire widths
   * @class
   */
  class Compact extends Packet.of({
    id: Field.uuid(),
    flags: Field.flags(['a', 'b', 'c']),
    created: Field.date(),
    digest: Field.bytes({ length: 4 }),
    end: Field.uint8(),
  }) {}

  const binCompact = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Compact>(
    1,
    Compact,
  )
  const compactPacket = Compact.of({
    id: uuid,
    flags: { a: true, b: false, c: true },
    created: new Date('2026-12-11T00:00:00.000Z'),
    digest: Uint8Array.of(1, 2, 3, 4),
    end: 9,
  })
  const compactWire = binCompact.encode(compactPacket) ?? new Uint8Array()
  expect<number>(compactWire.length).toBe(2 + 1 + 16 + 1 + 8 + 4 + 1)

  const badFlagBits = compactWire.slice()
  badFlagBits[2 + 1 + 16] = 0b1000_0001
  expect<string | null>(
    failure((): unknown => binCompact.decode(ByteBuf.wrap(badFlagBits))),
  ).toBe('Flags are invalid')

  const badDateWire = compactWire.slice()
  badDateWire[2 + 1 + 16 + 1] = 0x7f
  expect<string | null>(
    failure((): unknown => binCompact.decode(ByteBuf.wrap(badDateWire))),
  ).toBe('Date is out of range')

  /**
   * Packet testing duplicate Set rejection and compiled text guards
   * @class
   */
  class Guarded extends Packet.of({
    ids: Field.set<string>(Field.uuid(), { min: 1, max: 4 }),
    email: Field.string({ format: 'email' }),
    ip: Field.string({ format: 'ip' }),
    tag: Field.string({ ascii: true, noControl: true }),
    at: Field.date({ min: minDate, max: maxDate }),
  }) {}

  const jsonGuarded = JsonProtocol.of().add<Guarded>('g', Guarded)
  const xmlGuarded = XmlProtocol.of().add<Guarded>('g', Guarded)
  const binGuarded = BinaryProtocol.of({ length: 2, opcode: 1 }).add<Guarded>(
    1,
    Guarded,
  )
  const mpGuarded = MessagePackProtocol.of().add<Guarded>('g', Guarded)

  const validGuarded = Guarded.of({
    ids: new Set<string>([uuid]),
    email: 'a@b.co',
    ip: '127.0.0.1',
    tag: 'hello',
    at: new Date('2026-01-01T00:00:00.000Z'),
  })
  expect<unknown>(trip(jsonGuarded, validGuarded)).toEqual(validGuarded)
  expect<unknown>(trip(xmlGuarded, validGuarded)).toEqual(validGuarded)
  expect<unknown>(trip(binGuarded, validGuarded)).toEqual(validGuarded)
  expect<unknown>(trip(mpGuarded, validGuarded)).toEqual(validGuarded)

  expect<string | null>(
    failure((): unknown =>
      jsonGuarded.decode(
        ByteBuf.wrap(
          new TextEncoder().encode(
            `{"type":"g","ids":["${uuid}","${uuid.toUpperCase()}"],"email":"a@b.co","ip":"127.0.0.1","tag":"ok","at":"2026-01-01T00:00:00.000Z"}\n`,
          ),
        ),
      ),
    ),
  ).toBe('Item is repeated')
  expect<string | null>(
    failure((): unknown =>
      xmlGuarded.decode(
        ByteBuf.wrap(
          new TextEncoder().encode(
            `<g><ids><item>${uuid}</item><item>${uuid}</item></ids><email>a@b.co</email><ip>127.0.0.1</ip><tag>ok</tag><at>2026-01-01T00:00:00.000Z</at></g>\0`,
          ),
        ),
      ),
    ),
  ).toBe('Item is repeated')
  expect<string | null>(
    failure((): unknown =>
      jsonGuarded.decode(
        ByteBuf.wrap(
          new TextEncoder().encode(
            `{"type":"g","ids":["${uuid}"],"email":"bad@@example.com","ip":"127.0.0.1","tag":"ok","at":"2026-01-01T00:00:00.000Z"}\n`,
          ),
        ),
      ),
    ),
  ).toBe('Text does not match')
  expect<string | null>(
    failure((): unknown =>
      jsonGuarded.decode(
        ByteBuf.wrap(
          new TextEncoder().encode(
            `{"type":"g","ids":["${uuid}"],"email":"a@b.co","ip":"127.0.0.1","tag":"ok","at":"2026-02-30T00:00:00.000Z"}\n`,
          ),
        ),
      ),
    ),
  ).toBe('Date is invalid')
  expect<string | null>(
    failure((): unknown =>
      jsonGuarded.decode(
        ByteBuf.wrap(
          new TextEncoder().encode(
            `{"type":"g","ids":["${uuid}"],"email":"a@b.co","ip":"127.0.0.1","tag":"café","at":"2026-01-01T00:00:00.000Z"}\n`,
          ),
        ),
      ),
    ),
  ).toBe('Text is not ASCII')
  expect<string | null>(
    failure((): unknown =>
      binGuarded.encode(
        Guarded.of({
          ids: new Set<string>([uuid]),
          email: 'a@b.co',
          ip: '999.0.0.1',
          tag: 'ok',
          at: new Date('2026-01-01T00:00:00.000Z'),
        }),
      ),
    ),
  ).toBe('Text does not match')
  expect<string | null>(
    failure((): unknown => Field.bytes({ length: 4, min: 1 })),
  ).toBe('Limit is invalid')
  expect<string | null>(
    failure((): unknown => Field.flags(['__proto__'])),
  ).toBe('Flag is invalid')
  expect<string | null>(
    failure((): unknown =>
      Field.discriminated('room', { join: JoinEvent, kick: KickEvent }),
    ),
  ).toBe('Field collides with tag')

  const defaultSet = Field.set<number>(Field.uint8()).default(
    new Set<number>([1, 2]),
  )
  const copyA = defaultSet.fresh() as Set<number>
  copyA.add(3)
  expect<number[]>(Array.from(defaultSet.fresh())).toEqual([1, 2])

  const unsupportedItems: readonly FieldType<unknown>[] = [
    Field.date(),
    Field.bytes({ max: 8 }),
    Field.flags(['a']),
    Field.packet<JoinEvent>(JoinEvent),
    Field.list<number>(Field.uint8()),
    Field.set<number>(Field.uint8()),
    Field.tuple([Field.uint8(), Field.uint8()] as const),
    Field.map<string, number>(Field.string({ max: 8 }), Field.uint8()),
    Field.union([Field.string({ max: 8 }), Field.uint8()] as const),
    Field.discriminated('kind', { join: JoinEvent, kick: KickEvent }),
    Field.json(),
    Field.uint8().optional(),
    Field.uint8().default(1),
    Field.uint8().transform<string>({
      /**
       * Turns number into string
       * @param value wire number
       */
      decode: (value: number): string => String(value),
      /**
       * Turns string into number
       * @param value text representation
       */
      encode: (value: string): number => Number(value),
    }),
    Field.custom<number>({
      /**
       * Accepts numbers
       */
      refusal: (): string | null => null,
      /**
       * Reads zero
       */
      read: (): number => 0,
      /**
       * Writes nothing
       */
      write: (): void => undefined,
    }),
  ]
  for (const item of unsupportedItems) {
    expect<string | null>(
      failure((): unknown => Field.set<unknown>(item)),
    ).toBe('Set item is not supported')
  }
})
