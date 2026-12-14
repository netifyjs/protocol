import { expect, test } from 'bun:test'

import { DecoderError, EncoderError } from '@netifyjs/netify'

import {
  DeltaCodec,
  DeltaTracker,
  Field,
  Packet,
  Schema,
  type PacketReader,
  type PacketWriter,
} from '../../src/index.ts'

/**
 * Replicated entity state with quantised coordinates, flags, bytes, dates and tags
 * @class
 */
class EntityState extends Packet.of(
  {
    /**
     * Horizontal position
     */
    x: Field.quantized({
      /**
       * Minimum coordinate
       */
      min: -100,
      /**
       * Maximum coordinate
       */
      max: 100,
      /**
       * Precision bits
       */
      bits: 16,
    }),
    /**
     * Vertical position
     */
    y: Field.quantized({
      /**
       * Minimum coordinate
       */
      min: -100,
      /**
       * Maximum coordinate
       */
      max: 100,
      /**
       * Precision bits
       */
      bits: 16,
    }),
    /**
     * Remaining health points
     */
    hp: Field.uint16({
      /**
       * Upper bound
       */
      max: 1000,
    }),
    /**
     * Maximum health points
     */
    maxHp: Field.uint16({
      /**
       * Upper bound
       */
      max: 1000,
    }),
    /**
     * Movement and combat flags
     */
    flags: Field.flags(['moving', 'jumping', 'shielded'] as const),
    /**
     * Raw appearance payload
     */
    skin: Field.bytes({
      /**
       * Maximum byte length
       */
      max: 16,
    }),
    /**
     * Last server update timestamp
     */
    updatedAt: Field.date(),
    /**
     * Active status effect names
     */
    tags: Field.set(Field.string({ max: 16 }), {
      /**
       * Maximum tag count
       */
      max: 8,
    }),
  },
  {
    /**
     * Health cannot exceed maximum health
     * @param packet state under test
     */
    check: (packet): string | null =>
      packet.hp > packet.maxHp ? 'Health exceeds maximum' : null,
  },
) {}

/**
 * Schema with zero fields
 * @class
 */
class EmptyState extends Packet.of({}) {}

/**
 * Schema with a custom field lacking binary hooks
 * @class
 */
class TextOnlyState extends Packet.of({
  /**
   * Non-binary custom value
   */
  note: Field.custom<string>({
    /**
     * Validates non-empty string
     * @param value candidate value
     */
    refusal: (value: unknown): string | null =>
      typeof value === 'string' ? null : 'Note is invalid',
  }),
}) {}

/**
 * Builds a packet class with a requested count of uint8 fields
 * @param count number of fields to declare
 */
const makeWideState = (
  count: number,
): ReturnType<
  typeof Packet.of<Record<string, ReturnType<typeof Field.uint8>>>
> => {
  const fields: Record<string, ReturnType<typeof Field.uint8>> = {}
  for (let index = 0; index < count; index++) {
    fields[`f${String(index)}`] = Field.uint8()
  }

  return Packet.of(fields)
}

test('encodes full snapshots, sparse diffs and returns null if unchanged', (): void => {
  const codec = DeltaCodec.of<EntityState>(EntityState)
  expect<1 | 2 | 4>(codec.maskWidth).toBe(1)
  expect<number>(codec.validMask).toBe(0xff)

  const t0 = new Date(1_700_000_000_000)
  const initial = EntityState.of({
    x: 0,
    y: 0,
    hp: 100,
    maxHp: 200,
    flags: { moving: false, jumping: false, shielded: false },
    skin: new Uint8Array([1, 2, 3]),
    updatedAt: t0,
    tags: new Set<string>(['spawn']),
  })

  const full = codec.encodeFull(initial)
  expect<number | undefined>(full[0]).toBe(0x01)

  const decoded = codec.decodeFull(full)
  expect<boolean>(decoded instanceof EntityState).toBe(true)
  expect<number>(decoded.hp).toBe(100)
  expect<Uint8Array>(decoded.skin).toEqual(new Uint8Array([1, 2, 3]))
  expect<number>(decoded.updatedAt.getTime()).toBe(t0.getTime())
  expect<string[]>([...decoded.tags]).toEqual(['spawn'])

  const sameCopy = EntityState.of({
    x: decoded.x,
    y: decoded.y,
    hp: 100,
    maxHp: 200,
    flags: { moving: false, jumping: false, shielded: false },
    skin: new Uint8Array([1, 2, 3]),
    updatedAt: new Date(1_700_000_000_000),
    tags: new Set<string>(['spawn']),
  })
  expect<Uint8Array | null>(codec.encodeDiff(decoded, sameCopy)).toBeNull()

  const moved = EntityState.of({
    x: 42.5,
    y: decoded.y,
    hp: 85,
    maxHp: 200,
    flags: { moving: true, jumping: false, shielded: true },
    skin: new Uint8Array([1, 2, 3]),
    updatedAt: new Date(1_700_000_000_000),
    tags: new Set<string>(['spawn']),
  })

  const patch = codec.encodeDiff(decoded, moved)
  expect<boolean>(patch !== null).toBe(true)
  if (patch === null) throw new Error('Expected delta patch')

  expect<number | undefined>(patch[0]).toBe(0x00)
  expect<number | undefined>(patch[1]).toBe(0b00010101)
  expect<boolean>(patch.length < full.length).toBe(true)

  const applied = codec.apply(decoded, patch)
  expect<boolean>(applied instanceof EntityState).toBe(true)
  expect<number>(Math.abs(applied.x - 42.5)).toBeLessThan(0.01)
  expect<number>(applied.hp).toBe(85)
  expect<boolean>(applied.flags.moving).toBe(true)
  expect<boolean>(applied.flags.shielded).toBe(true)
  expect<Uint8Array>(applied.skin).toEqual(new Uint8Array([1, 2, 3]))
  expect<string[]>([...applied.tags]).toEqual(['spawn'])

  const changedBytesAndTags = EntityState.of({
    x: applied.x,
    y: applied.y,
    hp: 85,
    maxHp: 200,
    flags: { moving: true, jumping: false, shielded: true },
    skin: new Uint8Array([9, 8]),
    updatedAt: new Date(1_700_000_005_000),
    tags: new Set<string>(['spawn', 'haste']),
  })
  const secondPatch = codec.encodeDiff(applied, changedBytesAndTags)
  if (secondPatch === null) throw new Error('Expected second delta patch')

  const finalState = codec.apply(applied, secondPatch)
  expect<Uint8Array>(finalState.skin).toEqual(new Uint8Array([9, 8]))
  expect<number>(finalState.updatedAt.getTime()).toBe(1_700_000_005_000)
  expect<boolean>(finalState.tags.has('haste')).toBe(true)

  const viaApplyFull = codec.apply(finalState, full)
  expect<number>(viaApplyFull.hp).toBe(100)
  expect<Uint8Array>(viaApplyFull.skin).toEqual(new Uint8Array([1, 2, 3]))
})

test('supports 2-byte and 4-byte bitmasks and rejects unsupported schemas', (): void => {
  const MidState = makeWideState(12)
  const midCodec = DeltaCodec.of(MidState)
  expect<1 | 2 | 4>(midCodec.maskWidth).toBe(2)
  expect<number>(midCodec.validMask).toBe(0x0fff)

  const WideState = makeWideState(32)
  const wideCodec = DeltaCodec.of<Record<string, number>>(WideState)
  expect<1 | 2 | 4>(wideCodec.maskWidth).toBe(4)
  expect<number>(wideCodec.validMask).toBe(0xffffffff)

  const baseValues: Record<string, number> = {}
  const nextValues: Record<string, number> = {}
  for (let index = 0; index < 32; index++) {
    baseValues[`f${String(index)}`] = 1
    nextValues[`f${String(index)}`] = index === 31 ? 99 : 1
  }

  const base = WideState.of(baseValues)
  const next = WideState.of(nextValues)
  const patch = wideCodec.encodeDiff(base, next)
  if (patch === null) throw new Error('Expected wide patch')

  expect<number>(patch.length).toBe(6)
  expect<number | undefined>(patch[1]).toBe(0x80)
  const applied = wideCodec.apply(base, patch)
  expect<number>(applied['f31'] ?? 0).toBe(99)
  expect<number>(applied['f0'] ?? 0).toBe(1)

  expect<() => DeltaCodec<EmptyState>>(() =>
    DeltaCodec.of<EmptyState>(EmptyState),
  ).toThrow(RangeError)
  expect<() => unknown>(() => DeltaCodec.of(makeWideState(33))).toThrow(
    RangeError,
  )
  expect<() => DeltaCodec<TextOnlyState>>(() =>
    DeltaCodec.of<TextOnlyState>(TextOnlyState),
  ).toThrow(RangeError)
})

test('rejects corrupt buffers, invalid modes, stray mask bits, trailing bytes and rule breaches', (): void => {
  const SmallState = Packet.of(
    {
      /**
       * First counter
       */
      a: Field.uint8({
        /**
         * Cap on a
         */
        max: 10,
      }),
      /**
       * Second counter
       */
      b: Field.uint8({
        /**
         * Cap on b
         */
        max: 10,
      }),
    },
    {
      /**
       * Requires a <= b
       * @param packet state under test
       */
      check: (packet): string | null =>
        packet.a > packet.b ? 'Order is invalid' : null,
    },
  )

  const codec = DeltaCodec.of(SmallState)
  const base = SmallState.of({ a: 2, b: 5 })

  expect<() => Uint8Array>(() =>
    codec.encodeFull(SmallState.of({ a: 8, b: 3 })),
  ).toThrow(EncoderError)
  expect<() => Uint8Array | null>(() =>
    codec.encodeDiff(base, SmallState.of({ a: 8, b: 3 })),
  ).toThrow(EncoderError)

  expect<() => unknown>(() => codec.decodeFull(new Uint8Array())).toThrow(
    DecoderError,
  )
  expect<() => unknown>(() =>
    codec.decodeFull(new Uint8Array([0x00, 0x01, 4])),
  ).toThrow(DecoderError)
  expect<() => unknown>(() => codec.apply(base, new Uint8Array())).toThrow(
    DecoderError,
  )
  expect<() => unknown>(() =>
    codec.apply(base, new Uint8Array([0x02, 0x01, 3])),
  ).toThrow(DecoderError)
  expect<() => unknown>(() =>
    codec.apply(base, new Uint8Array([0x00])),
  ).toThrow(DecoderError)
  expect<() => unknown>(() =>
    codec.apply(base, new Uint8Array([0x00, 0x04, 3])),
  ).toThrow(DecoderError)
  expect<() => unknown>(() =>
    codec.apply(base, new Uint8Array([0x00, 0x01, 3, 0xff])),
  ).toThrow(DecoderError)
  expect<() => unknown>(() =>
    codec.apply(base, new Uint8Array([0x00, 0x01, 20])),
  ).toThrow(DecoderError)
  expect<() => unknown>(() =>
    codec.apply(base, new Uint8Array([0x00, 0x01, 9])),
  ).toThrow(DecoderError)

  const full = codec.encodeFull(base)
  const withGarbage = new Uint8Array(full.length + 1)
  withGarbage.set(full, 0)
  withGarbage[full.length] = 0xaa
  expect<() => unknown>(() => codec.decodeFull(withGarbage)).toThrow(
    DecoderError,
  )
})

test('tracks state across ticks with snapshots, partial patches and baseline flushes', (): void => {
  const codec = DeltaCodec.of<EntityState>(EntityState)
  const t0 = new Date(1_700_000_000_000)
  const tracker = DeltaTracker.of<EntityState>(
    EntityState,
    EntityState.of({
      x: 10,
      y: -5,
      hp: 100,
      maxHp: 100,
      flags: { moving: false, jumping: false, shielded: false },
      skin: new Uint8Array([7]),
      updatedAt: t0,
      tags: new Set<string>(),
    }),
  )

  expect<Uint8Array | null>(tracker.flush()).toBeNull()

  const snap = tracker.snapshot()
  let replica = codec.decodeFull(snap)
  expect<number>(replica.hp).toBe(100)

  tracker.patch({ hp: 75 })
  expect<number>(tracker.current.hp).toBe(75)

  const diff1 = tracker.flush()
  expect<boolean>(diff1 !== null).toBe(true)
  if (diff1 === null) throw new Error('Expected first diff')

  replica = codec.apply(replica, diff1)
  expect<number>(replica.hp).toBe(75)
  expect<Uint8Array | null>(tracker.flush()).toBeNull()

  tracker.update(
    EntityState.of({
      x: 12,
      y: -5,
      hp: 75,
      maxHp: 100,
      flags: { moving: true, jumping: false, shielded: false },
      skin: new Uint8Array([7]),
      updatedAt: t0,
      tags: new Set<string>(['sprint']),
    }),
  )

  const diff2 = tracker.flush()
  if (diff2 === null) throw new Error('Expected second diff')

  replica = codec.apply(replica, diff2)
  expect<boolean>(replica.flags.moving).toBe(true)
  expect<boolean>(replica.tags.has('sprint')).toBe(true)
})

/**
 * Class instance storing state only in a private field
 * @class
 */
class OpaqueValue {
  /**
   * Hidden numeric payload
   */
  readonly #value: number

  /**
   * @param value hidden integer payload
   */
  public constructor(value: number) {
    this.#value = value
  }

  /**
   * Exposes the hidden value for binary codecs
   */
  public read(): number {
    return this.#value
  }
}

test('diffs transformed, union, custom class and bijective collection fields accurately', (): void => {
  let checkCalls = 0
  /**
   * Schema exercising transformed, union, custom class and collection fields
   * @class
   */
  class ComplexState extends Packet.of(
    {
      /**
       * Opaque value mapped over uint16
       */
      score: Field.uint16().transform<OpaqueValue>({
        /**
         * Encodes private score into a wire integer
         * @param value opaque score instance
         */
        encode: (value: OpaqueValue): number => {
          const points = value.read()
          if (points < 0) throw new RangeError('Score is negative')

          return points
        },
        /**
         * Restores an opaque score from a wire integer
         * @param wire decoded integer
         */
        decode: (wire: number): OpaqueValue => new OpaqueValue(wire),
      }),
      /**
       * Tagged numeric or binary payload
       */
      choice: Field.union([
        Field.uint16(),
        Field.bytes({
          /**
           * Maximum payload byte length
           */
          max: 8,
        }),
      ]),
      /**
       * Custom opaque class with no enumerable keys
       */
      secret: Field.custom<OpaqueValue>({
        /**
         * Accepts only OpaqueValue instances
         * @param value candidate value
         */
        refusal: (value: unknown): string | null =>
          value instanceof OpaqueValue ? null : 'Secret is invalid',
        /**
         * Writes the hidden integer as uint16
         * @param value opaque instance
         * @param writer target packet writer
         */
        write: (value: OpaqueValue, writer: PacketWriter): void => {
          writer.uint16(value.read())
        },
        /**
         * Reads a uint16 back into an opaque instance
         * @param reader source packet reader
         */
        read: (reader: PacketReader): OpaqueValue =>
          new OpaqueValue(reader.uint16()),
      }),
      /**
       * Quantised number set requiring bijective matching
       */
      buckets: Field.set(
        Field.quantized({
          /**
           * Lower bound
           */
          min: 0,
          /**
           * Upper bound
           */
          max: 100,
          /**
           * Bit precision
           */
          bits: 8,
        }),
        {
          /**
           * Maximum set cardinality
           */
          max: 4,
        },
      ),
      /**
       * Map keyed by uint8 with byte array values
       */
      weights: Field.map(
        Field.uint8(),
        Field.bytes({
          /**
           * Maximum value byte length
           */
          max: 4,
        }),
        {
          /**
           * Maximum entry count
           */
          max: 4,
        },
      ),
      /**
       * Custom set exercising deepEqual bijective set matching
       */
      customSet: Field.custom<Set<Uint8Array>>({
        /**
         * Accepts sets of byte arrays
         * @param value candidate value
         */
        refusal: (value: unknown): string | null =>
          value instanceof Set ? null : 'Custom set is invalid',
        /**
         * Writes set length and single-byte items
         * @param value set of byte arrays
         * @param writer target packet writer
         */
        write: (value: Set<Uint8Array>, writer: PacketWriter): void => {
          writer.uint8(value.size)
          for (const item of value) {
            writer.uint8(item[0] ?? 0)
          }
        },
        /**
         * Reads set length and single-byte items
         * @param reader source packet reader
         */
        read: (reader: PacketReader): Set<Uint8Array> => {
          const count = reader.uint8()
          const result = new Set<Uint8Array>()
          for (let index = 0; index < count; index++) {
            result.add(new Uint8Array([reader.uint8()]))
          }

          return result
        },
      }),
    },
    {
      /**
       * Counts packet-level validation passes
       */
      check: (): string | null => {
        checkCalls += 1
        return null
      },
    },
  ) {}

  const codec = DeltaCodec.of<ComplexState>(ComplexState)
  const sharedSecret = new OpaqueValue(7)
  const base = ComplexState.of({
    score: new OpaqueValue(10),
    choice: new Uint8Array([1, 2]),
    secret: sharedSecret,
    buckets: new Set<number>([0.0001, 0.0002]),
    weights: new Map<number, Uint8Array>([
      [1, new Uint8Array([10])],
      [2, new Uint8Array([20])],
    ]),
    customSet: new Set<Uint8Array>([new Uint8Array([1]), new Uint8Array([1])]),
  })

  checkCalls = 0
  codec.encodeFull(base)
  expect<number>(checkCalls).toBe(1)

  const equalCopy = ComplexState.of({
    score: new OpaqueValue(10),
    choice: new Uint8Array([1, 2]),
    secret: sharedSecret,
    buckets: new Set<number>([0.0001, 0.0003]),
    weights: new Map<number, Uint8Array>([
      [2, new Uint8Array([20])],
      [1, new Uint8Array([10])],
    ]),
    customSet: new Set<Uint8Array>([new Uint8Array([1]), new Uint8Array([1])]),
  })
  expect<Uint8Array | null>(codec.encodeDiff(base, equalCopy)).toBeNull()

  const changedScore = codec.encodeDiff(
    base,
    codec.merge(base, { score: new OpaqueValue(25) }),
  )
  expect<boolean>(changedScore !== null).toBe(true)
  if (changedScore === null) throw new Error('Expected score diff')
  expect<number>(codec.apply(base, changedScore).score.read()).toBe(25)

  const throwingPrevious = codec.merge(base, { score: new OpaqueValue(-1) })
  const recoveredScore = codec.encodeDiff(throwingPrevious, base)
  expect<boolean>(recoveredScore !== null).toBe(true)

  const changedUnionValue = codec.encodeDiff(
    base,
    codec.merge(base, { choice: new Uint8Array([1, 3]) }),
  )
  expect<boolean>(changedUnionValue !== null).toBe(true)

  const changedUnionVariant = codec.encodeDiff(
    base,
    codec.merge(base, { choice: 500 }),
  )
  expect<boolean>(changedUnionVariant !== null).toBe(true)
  if (changedUnionVariant === null) throw new Error('Expected union diff')
  expect<number | Uint8Array>(
    codec.apply(base, changedUnionVariant).choice,
  ).toBe(500)

  const changedSecret = codec.encodeDiff(
    base,
    codec.merge(base, { secret: new OpaqueValue(9) }),
  )
  expect<boolean>(changedSecret !== null).toBe(true)
  if (changedSecret === null) throw new Error('Expected secret diff')
  expect<number>(codec.apply(base, changedSecret).secret.read()).toBe(9)

  const changedBuckets = codec.encodeDiff(
    base,
    codec.merge(base, {
      buckets: new Set<number>([0.0001, 50]),
    }),
  )
  expect<boolean>(changedBuckets !== null).toBe(true)

  const changedWeights = codec.encodeDiff(
    base,
    codec.merge(base, {
      weights: new Map<number, Uint8Array>([
        [1, new Uint8Array([10])],
        [2, new Uint8Array([99])],
      ]),
    }),
  )
  expect<boolean>(changedWeights !== null).toBe(true)

  const changedCustomSet = codec.encodeDiff(
    base,
    codec.merge(base, {
      customSet: new Set<Uint8Array>([
        new Uint8Array([1]),
        new Uint8Array([2]),
      ]),
    }),
  )
  expect<boolean>(changedCustomSet !== null).toBe(true)
})

test('skips unchanged fields on trusted encodeDiff and apply while validating untrusted inputs', (): void => {
  let aChecks = 0
  let bChecks = 0
  let ruleChecks = 0

  /**
   * Tracked pair verifying single-pass validation on diff and apply
   * @class
   */
  class PairState extends Packet.of(
    {
      /**
       * First value with validation counter
       */
      a: Field.uint16().check((value: number): string | null => {
        aChecks += 1
        return value <= 100 ? null : 'Value is too large'
      }),
      /**
       * Second value with validation counter
       */
      b: Field.uint16().check((value: number): string | null => {
        bChecks += 1
        return value <= 100 ? null : 'Value is too large'
      }),
    },
    {
      /**
       * Cross-field rule checking a <= b
       * @param packet state under test
       */
      check: (packet): string | null => {
        ruleChecks += 1
        return packet.a > packet.b ? 'Order is invalid' : null
      },
    },
  ) {}

  const codec = DeltaCodec.of<PairState>(PairState)
  const base = PairState.of({ a: 10, b: 50 })
  const next = PairState.of({ a: 20, b: 50 })

  aChecks = 0
  bChecks = 0
  ruleChecks = 0
  const patch = codec.encodeDiff(base, next)
  if (patch === null) throw new Error('Expected delta patch')
  expect<number>(aChecks).toBe(1)
  expect<number>(bChecks).toBe(0)
  expect<number>(ruleChecks).toBe(1)

  expect<() => Uint8Array | null>((): Uint8Array | null =>
    codec.encodeDiff(base, PairState.of({ a: 80, b: 50 })),
  ).toThrow(EncoderError)

  const plainBase = { a: 10, b: 500 } as unknown as PairState
  const plainNext = { a: 20, b: 500 } as unknown as PairState
  expect<() => Uint8Array | null>((): Uint8Array | null =>
    codec.encodeDiff(plainBase, plainNext),
  ).toThrow(EncoderError)

  aChecks = 0
  bChecks = 0
  ruleChecks = 0
  const applied = codec.apply(base, patch)
  expect<number>(applied.a).toBe(20)
  expect<number>(applied.b).toBe(50)
  expect<number>(aChecks).toBe(1)
  expect<number>(bChecks).toBe(0)
  expect<number>(ruleChecks).toBe(1)

  expect<() => PairState>((): PairState =>
    codec.apply(plainBase, patch),
  ).toThrow(DecoderError)
})

test('rejects cyclic or overly deep graphs in encodeDiff without stack overflow', (): void => {
  /**
   * Self-referencing node for recursive delta equality tests
   * @class
   */
  class ChainNode {
    /**
     * Wire schema populated below for recursion
     */
    public static schema: Schema = Schema.of({})

    /**
     * Optional child node
     */
    public next: ChainNode | null

    /**
     * @param next child node
     */
    public constructor(next: ChainNode | null) {
      this.next = next
    }

    /**
     * Builds a node from decoded fields
     * @param values decoded fields
     */
    public static from(values: Readonly<Record<string, unknown>>): ChainNode {
      return new ChainNode((values['next'] as ChainNode | null) ?? null)
    }
  }
  ChainNode.schema = Schema.of({
    /**
     * Next link in the chain
     */
    next: Field.packet<ChainNode>(ChainNode).optional(),
  })

  const codec = DeltaCodec.of<ChainNode>(ChainNode)
  const leftCycle = new ChainNode(null)
  const rightCycle = new ChainNode(null)
  leftCycle.next = leftCycle
  rightCycle.next = rightCycle

  expect<() => Uint8Array | null>((): Uint8Array | null =>
    codec.encodeDiff(leftCycle, rightCycle),
  ).toThrow(EncoderError)

  let leftDeep = new ChainNode(null)
  let rightDeep = new ChainNode(null)
  for (let index = 0; index < 270; index++) {
    leftDeep = new ChainNode(leftDeep)
    rightDeep = new ChainNode(rightDeep)
  }

  expect<() => Uint8Array | null>((): Uint8Array | null =>
    codec.encodeDiff(leftDeep, rightDeep),
  ).toThrow(EncoderError)

  const shallowLeft = new ChainNode(new ChainNode(null))
  const shallowRight = new ChainNode(new ChainNode(null))
  expect<Uint8Array | null>(
    codec.encodeDiff(shallowLeft, shallowRight),
  ).toBeNull()
})

test('caches TransformField encoding in encodeDiff and matches projected collections', (): void => {
  let encodesForNext = 0
  let trackedTarget: OpaqueValue | null = null

  /**
   * State exercising transform encoding count and projected sets and maps
   * @class
   */
  class ProjectedState extends Packet.of({
    /**
     * Transformed integer with packet rule
     */
    score: Field.uint16({
      /**
       * Upper bound on wire value
       */
      max: 100,
    })
      .transform<OpaqueValue>({
        /**
         * Encodes opaque value into uint16
         * @param value opaque instance
         */
        encode: (value: OpaqueValue): number => {
          if (value === trackedTarget) encodesForNext += 1

          const points = value.read()
          if (points < 0) throw new RangeError('Score is negative')

          return points
        },
        /**
         * Restores opaque value from uint16
         * @param wire decoded integer
         */
        decode: (wire: number): OpaqueValue => new OpaqueValue(wire),
      })
      .check((value: OpaqueValue): string | null =>
        value.read() % 2 === 0 ? null : 'Score must be even',
      ),
    /**
     * Quantised coordinate set
     */
    coords: Field.set(
      Field.quantized({
        /**
         * Lower bound
         */
        min: 0,
        /**
         * Upper bound
         */
        max: 100,
        /**
         * Bit precision
         */
        bits: 8,
      }),
    ),
    /**
     * Timestamp map keyed by slot id
     */
    timeline: Field.map(Field.uint16(), Field.date()),
    /**
     * Flag map keyed by slot id
     */
    statuses: Field.map(
      Field.uint16(),
      Field.flags(['active', 'alert'] as const),
    ),
  }) {}

  const codec = DeltaCodec.of<ProjectedState>(ProjectedState)
  const t1 = new Date(1_700_000_000_000)
  const t2 = new Date(1_700_000_005_000)
  const base = ProjectedState.of({
    score: new OpaqueValue(10),
    coords: new Set<number>([0.0001, 0.0002, 50]),
    timeline: new Map<number, Date>([
      [1, t1],
      [2, t2],
    ]),
    statuses: new Map<
      number,
      { readonly active: boolean; readonly alert: boolean }
    >([
      [1, { active: true, alert: false }],
      [2, { active: false, alert: true }],
    ]),
  })

  const updatedScore = new OpaqueValue(24)
  trackedTarget = updatedScore
  encodesForNext = 0
  const changedScore = codec.encodeDiff(
    base,
    codec.merge(base, { score: updatedScore }),
  )
  if (changedScore === null) throw new Error('Expected score patch')
  expect<number>(encodesForNext).toBe(1)
  expect<number>(codec.apply(base, changedScore).score.read()).toBe(24)

  trackedTarget = base.score
  encodesForNext = 0
  expect<Uint8Array | null>(codec.encodeDiff(base, base)).toBeNull()
  expect<number>(encodesForNext).toBe(0)

  expect<() => Uint8Array | null>((): Uint8Array | null =>
    codec.encodeDiff(base, codec.merge(base, { score: new OpaqueValue(-5) })),
  ).toThrow(EncoderError)
  expect<() => Uint8Array | null>((): Uint8Array | null =>
    codec.encodeDiff(base, codec.merge(base, { score: new OpaqueValue(200) })),
  ).toThrow(EncoderError)
  expect<() => Uint8Array | null>((): Uint8Array | null =>
    codec.encodeDiff(base, codec.merge(base, { score: new OpaqueValue(13) })),
  ).toThrow(EncoderError)

  const equivalent = ProjectedState.of({
    score: new OpaqueValue(10),
    coords: new Set<number>([50, 0.0001, 0.0003]),
    timeline: new Map<number, Date>([
      [2, new Date(1_700_000_005_000)],
      [1, new Date(1_700_000_000_000)],
    ]),
    statuses: new Map<
      number,
      { readonly active: boolean; readonly alert: boolean }
    >([
      [2, { active: false, alert: true }],
      [1, { active: true, alert: false }],
    ]),
  })
  expect<Uint8Array | null>(codec.encodeDiff(base, equivalent)).toBeNull()

  const differentMultiplicity = codec.merge(base, {
    coords: new Set<number>([0.0001, 50, 50.0001]),
  })
  expect<boolean>(codec.encodeDiff(base, differentMultiplicity) !== null).toBe(
    true,
  )

  const changedTimeline = codec.merge(base, {
    timeline: new Map<number, Date>([
      [1, new Date(1_700_000_009_000)],
      [2, new Date(1_700_000_005_000)],
    ]),
  })
  const timelinePatch = codec.encodeDiff(base, changedTimeline)
  if (timelinePatch === null) throw new Error('Expected timeline patch')
  expect<number | undefined>(
    codec.apply(base, timelinePatch).timeline.get(1)?.getTime(),
  ).toBe(1_700_000_009_000)

  const changedStatuses = codec.merge(base, {
    statuses: new Map<
      number,
      { readonly active: boolean; readonly alert: boolean }
    >([
      [1, { active: true, alert: true }],
      [2, { active: false, alert: true }],
    ]),
  })
  const statusesPatch = codec.encodeDiff(base, changedStatuses)
  if (statusesPatch === null) throw new Error('Expected statuses patch')
  expect<boolean | undefined>(
    codec.apply(base, statusesPatch).statuses.get(1)?.alert,
  ).toBe(true)
})
