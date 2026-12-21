import { expect, test } from 'bun:test'

import { Field, Packet, type FieldType } from '../../src/index.ts'
import { type ParityRoute } from '../fixtures/parity/route/index.ts'
import { ParityRoutes } from '../fixtures/parity/routes/index.ts'

/**
 * Two numbers in a packet of their own
 * @class
 */
class Point extends Packet.of({
  x: Field.int16(),
  y: Field.int16(),
}) {}

/**
 * First half of a union told apart by a literal
 * @class
 */
class Join extends Packet.of({
  op: Field.literal('join'),
  room: Field.string(),
}) {}

/**
 * Second half of the union
 * @class
 */
class Leave extends Packet.of({
  op: Field.literal('leave'),
  why: Field.optional<string>(Field.string()),
}) {}

/**
 * Upper case on the wire, lower case in the packet
 */
const shout = Field.transform<string, string>(Field.string(), {
  decode: (wire: string): string => wire.toLowerCase(),
  encode: (value: string): string => value.toUpperCase(),
})

/**
 * Whole number that brings its own codec
 */
const custom = Field.custom<number>({
  refusal: (value: unknown): string | null =>
    typeof value === 'number' ? null : 'Number is invalid',
  read: (reader): number => reader.uint8(),
  write: (value: number, writer): void => {
    writer.uint8(value)
  },
  parse: (raw: unknown): number => Number(raw),
  serialize: (value: number): unknown => value,
})

/**
 * Every field kind with values that tend to go wrong
 */
const cases: readonly (readonly [string, FieldType<unknown>, unknown[]])[] = [
  ['int8', Field.int8(), [-128, 0, 127]],
  ['uint8', Field.uint8(), [0, 255]],
  ['int16', Field.int16(), [-32_768, 32_767]],
  ['uint16', Field.uint16(), [0, 65_535]],
  ['int32', Field.int32(), [-2_147_483_648, 2_147_483_647]],
  ['uint32', Field.uint32(), [0, 4_294_967_295]],
  ['float32', Field.float32(), [0, 1.5, -1024.25]],
  ['float64', Field.float64(), [0.1, 1e300, 5e-324, -7]],
  ['varint', Field.varint(), [0, -1, Number.MIN_SAFE_INTEGER]],
  ['varuint', Field.varuint(), [0, 300, Number.MAX_SAFE_INTEGER]],
  ['quantized', Field.quantized({ min: 0, max: 255, bits: 8 }), [0, 128, 255]],
  ['int64', Field.int64(), [-(2n ** 63n), 0n, 2n ** 63n - 1n]],
  ['uint64', Field.uint64(), [0n, 2n ** 53n + 1n, 2n ** 64n - 1n]],
  ['boolean', Field.boolean(), [true, false]],
  [
    'string',
    Field.string(),
    ['', 'plain', '\ufeffmark', '<a&b> "q" \\', 'żółć 😀', 'x'.repeat(300)],
  ],
  ['bytes', Field.bytes(), [new Uint8Array(0), Uint8Array.of(0, 128, 255)]],
  ['fixed bytes', Field.bytes({ length: 3 }), [Uint8Array.of(1, 2, 3)]],
  ['uuid', Field.uuid(), ['0189c2f0-7b1a-7c3d-8e4f-5a6b7c8d9e0f']],
  ['flags', Field.flags(['up', 'down']), [{ up: true, down: false }]],
  ['date', Field.date(), [new Date(0), new Date(1_700_000_000_123)]],
  ['choice', Field.choice(['red', 'blue']), ['red', 'blue']],
  ['literal text', Field.literal('v1'), ['v1']],
  ['literal number', Field.literal(7), [7]],
  ['literal flag', Field.literal(true), [true]],
  [
    'json',
    Field.json(),
    [null, 1.5, '<&>', [], { a: [1, { b: null }], c: 'd' }],
  ],
  ['custom', custom, [0, 41]],
  ['list', Field.list(Field.string()), [['a', '\ufeff', '&'], [], ['a']]],
  ['set', Field.set(Field.uint8()), [new Set(), new Set([1, 2])]],
  ['tuple', Field.tuple([Field.uint8(), Field.string()]), [[1, 'a']]],
  [
    'map',
    Field.map(Field.string(), Field.uint8()),
    [new Map(), new Map([['a', 1]])],
  ],
  [
    'map by uuid',
    Field.map(Field.uuid(), Field.boolean()),
    [new Map([['0189c2f0-7b1a-7c3d-8e4f-5a6b7c8d9e0f', true]])],
  ],
  [
    'map by int',
    Field.map(Field.int16(), Field.string()),
    [
      new Map([
        [1, 'b'],
        [12, 'c'],
        [-5, 'a'],
      ]),
    ],
  ],
  [
    'map by float',
    Field.map(Field.float64(), Field.uint8()),
    [new Map([[1.5, 1]])],
  ],
  ['optional', Field.optional(Field.string()), [null, '', 'a']],
  ['list of optional', Field.list(Field.optional(Field.uint8())), [[null, 1]]],
  [
    'list of optional text',
    Field.list(Field.optional(Field.string())),
    [[null, '', 'x', null]],
  ],
  [
    'map to optional',
    Field.map(Field.string(), Field.optional(Field.uint8())),
    [
      new Map([
        ['a', null],
        ['b', 2],
      ]),
    ],
  ],
  [
    'tuple with optional',
    Field.tuple([Field.optional(Field.uint8()), Field.uint8()]),
    [
      [null, 1],
      [2, 1],
    ],
  ],
  ['default', Field.default(Field.uint16(), 3), [3, 4]],
  [
    'default over optional',
    Field.default(Field.optional(Field.uint8()), 3),
    [null, 3],
  ],
  ['transform', shout, ['quiet']],
  ['list of transform', Field.list(shout), [['one', 'two']]],
  [
    'transform over optional',
    Field.transform<number | null, number>(Field.optional(Field.uint8()), {
      decode: (wire: number | null): number => wire ?? -1,
      encode: (value: number): number | null => (value < 0 ? null : value),
    }),
    [-1, 4],
  ],
  ['packet', Field.packet(Point), [Point.of({ x: -1, y: 2 })]],
  [
    'list of packets',
    Field.list(Field.packet(Leave)),
    [
      [
        Leave.of({ op: 'leave', why: null }),
        Leave.of({ op: 'leave', why: 'bye' }),
      ],
    ],
  ],
  [
    'union of scalars',
    Field.union([Field.uint8(), Field.boolean(), Field.string()]),
    [7, true, 'seven'],
  ],
  [
    'union of packets',
    Field.union([Field.packet(Join), Field.packet(Leave)]),
    [
      Join.of({ op: 'join', room: 'hall' }),
      Leave.of({ op: 'leave', why: null }),
    ],
  ],
  [
    'discriminated',
    Field.discriminated('kind', { point: Point, join: Join }),
    [Point.of({ x: 1, y: 2 }), Join.of({ op: 'join', room: 'hall' })],
  ],
]

/**
 * Checks that every route reads what every other route wrote
 * @param routes all the paths of one encoding
 * @param packet value going round
 * @param label where it came from
 */
const agree = (
  routes: readonly ParityRoute[],
  packet: object,
  label: string,
): void => {
  for (const writer of routes) {
    const bytes = writer.encode(packet)

    for (const reader of routes) {
      let seen: unknown
      try {
        seen = reader.decode(bytes)
      } catch (error) {
        seen = error
      }

      expect<unknown>(
        seen,
        `${label}, ${writer.name} to ${reader.name}`,
      ).toEqual(packet)
    }
  }
}

test.each(cases)(
  'gives the same %s on every path',
  (name: string, field: FieldType<unknown>, values: unknown[]): void => {
    /**
     * The field between two others
     * @class
     */
    class Sample extends Packet.of({
      before: Field.uint8(),
      it: field,
      after: Field.uint8(),
    }) {}

    const encodings: Readonly<Record<string, readonly ParityRoute[]>> = {
      binary: ParityRoutes.binary(Sample),
      msgpack: ParityRoutes.msgpack(Sample),
      json: ParityRoutes.json(Sample),
      xml: ParityRoutes.xml(Sample),
    }

    for (const [encoding, routes] of Object.entries(encodings)) {
      for (const value of values) {
        const packet = Sample.of({ before: 1, it: value, after: 2 })
        agree(routes, packet, `${name} in ${encoding}`)
      }
    }

    for (const route of ParityRoutes.compiled(Sample)) {
      const packet = Sample.of({ before: 1, it: values.at(-1), after: 2 })
      agree([route], packet, `${name} compiled`)
    }
  },
)
