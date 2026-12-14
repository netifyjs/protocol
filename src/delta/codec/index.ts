import { ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'

import { PacketReader } from '../../binary/reader/index.ts'
import type { WireCache } from '../../binary/shape/cache/index.ts'
import { BinaryShape } from '../../binary/shape/index.ts'
import type { ShapeResolver } from '../../binary/shape/resolver/index.ts'
import type { BinaryUnit } from '../../binary/shape/unit/index.ts'
import type { Write } from '../../binary/shape/write/index.ts'
import { BinaryFieldWriters } from '../../binary/shape/writers/index.ts'
import { PacketWriter } from '../../binary/writer/index.ts'
import { TransformField } from '../../field/transform/index.ts'
import { Packet } from '../../packet/index.ts'
import type { SchemaEntry, SchemaType } from '../../schema/index.ts'
import type { DeltaApplier } from '../applier/index.ts'
import type { FieldEqual } from '../comparator/index.ts'
import { FieldEquality } from '../equal/index.ts'
import type { PacketMaker } from '../maker/index.ts'
import type { DeltaMerger } from '../merger/index.ts'
import { DeltaPlan } from '../plan/index.ts'

/**
 * Dirty-field bitmask delta encoder and decoder over a packet schema
 * @class
 */
export class DeltaCodec<P extends object> {
  /**
   * Wire header byte marking a full state snapshot
   */
  private static readonly fullMode: number = 0x01

  /**
   * Wire header byte marking a sparse delta patch
   */
  private static readonly deltaMode: number = 0x00

  /**
   * Most schema fields supported in one bitmask
   */
  private static readonly maxFields: number = 32

  /**
   * Maximum encoded snapshot or patch byte size
   */
  private static readonly writerLimit: number = 16 * 1024 * 1024

  /**
   * Bitmask byte width on the wire
   */
  public readonly maskWidth: 1 | 2 | 4

  /**
   * Bitmask covering every declared field bit
   */
  public readonly validMask: number

  /**
   * Packet class this codec encodes and reconstructs
   */
  private readonly type: SchemaType<P>

  /**
   * Schema entries in wire order
   */
  private readonly entries: readonly SchemaEntry[]

  /**
   * Compiled binary shape for the packet schema
   */
  private readonly shape: BinaryShape<P>

  /**
   * Positional constructor for plain packet subclasses, or null
   */
  private readonly maker: PacketMaker<P> | null

  /**
   * Compiled sparse patch applier for plain packet subclasses, or null
   */
  private readonly applier: DeltaApplier<P> | null

  /**
   * Compiled partial overlay builder for plain packet subclasses, or null
   */
  private readonly merger: DeltaMerger<P> | null

  /**
   * Reusable positional scratch array used as a fallback under strict CSP, or null
   */
  private readonly scratch: unknown[] | null

  /**
   * Equality comparators aligned with schema entries
   */
  private readonly comparators: readonly FieldEqual[]

  /**
   * Cache-aware writers for top-level transform fields aligned with schema entries
   */
  private readonly transformWrites: readonly (Write | null)[]

  /**
   * Wire caches shared between transform equality checks and writers
   */
  private readonly transformCaches: readonly WireCache[]

  /**
   * Reused big-endian writer for snapshots and patches
   */
  private readonly writer: PacketWriter

  /**
   * Reused big-endian reader for decoding snapshots and patches
   */
  private readonly reader: PacketReader

  /**
   * Reused byte buffer wrapper for zero-allocation decode setup
   */
  private readonly buffer: ByteBuf

  /**
   * @param type packet class carrying the schema
   * @param shape compiled binary shape
   * @param maskWidth bitmask byte width on the wire
   * @param validMask bitmask covering every declared field bit
   * @param comparators field equality functions in schema order
   * @param transformWrites cache-aware writers for transform fields
   * @param transformCaches wire caches cleared after each diff pass
   */
  private constructor(
    type: SchemaType<P>,
    shape: BinaryShape<P>,
    maskWidth: 1 | 2 | 4,
    validMask: number,
    comparators: readonly FieldEqual[],
    transformWrites: readonly (Write | null)[],
    transformCaches: readonly WireCache[],
  ) {
    const maker = Packet.maker<P>(type) as PacketMaker<P> | null
    const applier =
      maker === null ? null : DeltaPlan.applier<P>(type.schema.entries, maker)
    const merger =
      maker === null ? null : DeltaPlan.merger<P>(type.schema.entries, maker)

    this.type = type
    this.entries = type.schema.entries
    this.shape = shape
    this.maskWidth = maskWidth
    this.validMask = validMask
    this.maker = maker
    this.applier = applier
    this.merger = merger
    this.scratch =
      maker !== null && (applier === null || merger === null)
        ? new Array<unknown>(type.schema.entries.length)
        : null
    this.comparators = comparators
    this.transformWrites = transformWrites
    this.transformCaches = transformCaches
    this.writer = new PacketWriter(DeltaCodec.writerLimit, 'big')
    this.reader = new PacketReader('big')
    this.buffer = ByteBuf.wrap(new Uint8Array(0))
  }

  /**
   * Compiles a delta codec for a packet class with 1 to 32 binary fields
   * @param type packet class carrying the schema
   */
  public static of<P extends object>(type: SchemaType<P>): DeltaCodec<P> {
    const entries = type.schema.entries
    const count = entries.length
    if (count === 0) throw new RangeError('Delta schema has no fields')
    if (count > DeltaCodec.maxFields) {
      throw new RangeError('Delta schema has too many fields')
    }

    const refusal = BinaryShape.refusal(type)
    if (refusal !== null) throw new RangeError(refusal)

    const knownShapes = new Map<unknown, BinaryShape<unknown>>()
    let shape: BinaryShape<P>
    try {
      shape = BinaryShape.of<P>(type, knownShapes)
    } catch (cause) {
      throw new RangeError(
        cause instanceof Error ? cause.message : 'Schema has no binary form',
        { cause },
      )
    }

    const resolve: ShapeResolver = (
      nested: SchemaType<unknown>,
    ): BinaryUnit<unknown> => BinaryShape.of<unknown>(nested, knownShapes)
    const maskWidth: 1 | 2 | 4 = count <= 8 ? 1 : count <= 16 ? 2 : 4
    const validMask = count === 32 ? 0xffffffff : ((1 << count) - 1) >>> 0
    const seen = new Map<unknown, FieldEqual>()
    const comparators: FieldEqual[] = []
    const transformWrites: (Write | null)[] = []
    const transformCaches: WireCache[] = []

    for (const entry of entries) {
      if (TransformField.is(entry.field)) {
        const cache: WireCache = {
          has: false,
          input: undefined,
          wire: undefined,
        }
        transformCaches.push(cache)
        transformWrites.push(
          BinaryFieldWriters.compile(entry.field, resolve, cache),
        )
        comparators.push(FieldEquality.of(entry.field, seen, cache))
      } else {
        transformWrites.push(null)
        comparators.push(FieldEquality.of(entry.field, seen))
      }
    }

    return new DeltaCodec<P>(
      type,
      shape,
      maskWidth,
      validMask,
      comparators,
      transformWrites,
      transformCaches,
    )
  }

  /**
   * Encodes every schema field as a full state snapshot
   * @param state packet instance to serialise
   */
  public encodeFull(state: P): Uint8Array {
    this.writer.start(1)
    this.writer.put(0, 1, DeltaCodec.fullMode)
    try {
      this.shape.write(state, this.writer)
    } finally {
      this.shape.clearCaches()
    }

    return this.writer.copy()
  }

  /**
   * Encodes fields changed between two states, or null
   * @param previous baseline packet state
   * @param next updated packet state
   */
  public encodeDiff(previous: P, next: P): Uint8Array | null {
    const candidate: unknown = next
    if (
      typeof candidate !== 'object' ||
      candidate === null ||
      Array.isArray(candidate)
    ) {
      throw new EncoderError('Packet is invalid')
    }

    const typeConstructor: unknown = this.type
    const trustedPrevious =
      typeof typeConstructor === 'function' &&
      previous instanceof typeConstructor
    const entries = this.entries
    const previousRecord = previous as Readonly<Record<string, unknown>>
    const nextRecord = next as Readonly<Record<string, unknown>>
    let mask = 0

    this.writer.start(1 + this.maskWidth)
    try {
      for (let index = 0; index < entries.length; index++) {
        const entry = entries[index]
        const equal = this.comparators[index]
        if (entry === undefined || equal === undefined) continue

        const nextValue = nextRecord[entry.name]
        if (!equal(previousRecord[entry.name], nextValue)) {
          mask = (mask | (1 << index)) >>> 0
          const transformWrite = this.transformWrites[index]
          if (transformWrite !== undefined && transformWrite !== null) {
            transformWrite(nextValue, this.writer)
          } else {
            this.shape.writeField(index, nextValue, this.writer)
          }
        } else if (!trustedPrevious) {
          const reason = entry.field.refusal(nextValue)
          if (reason !== null) throw new EncoderError(reason)
        }
      }

      const breach = this.type.schema.breach(next)
      if (breach !== null) throw new EncoderError(breach)
    } finally {
      this.clearTransformCaches()
      this.shape.clearCaches()
    }

    if (mask === 0) return null

    this.writer.put(0, 1, DeltaCodec.deltaMode)
    this.writer.put(1, this.maskWidth, mask)
    return this.writer.copy()
  }

  /**
   * Clears cached transform wire values between diff passes
   */
  private clearTransformCaches(): void {
    for (const cache of this.transformCaches) {
      cache.has = false
      cache.input = undefined
      cache.wire = undefined
    }
  }

  /**
   * Decodes and validates a full state snapshot
   * @param bytes encoded snapshot bytes
   */
  public decodeFull(bytes: Uint8Array): P {
    if (bytes.length < 1) throw new DecoderError('Packet is too short')
    if (bytes[0] !== DeltaCodec.fullMode) {
      throw new DecoderError('Delta mode is invalid')
    }

    const buffer = ByteBuf.wrapInto(bytes, this.buffer)
    buffer.readerIndex = 1
    this.reader.begin(buffer, bytes.length)

    try {
      const packet = this.shape.read(this.reader)
      if (this.reader.remaining !== 0) {
        throw new DecoderError('Packet has bytes left over')
      }

      return packet
    } finally {
      this.reader.reset()
      buffer.clearBacking()
    }
  }

  /**
   * Applies either a full snapshot or a sparse delta patch onto a base state
   * @param base existing state before the update
   * @param patch encoded snapshot or delta bytes
   */
  public apply(base: P, patch: Uint8Array): P {
    if (patch.length < 1) throw new DecoderError('Packet is too short')

    const mode = patch[0]
    if (mode === DeltaCodec.fullMode) return this.decodeFull(patch)
    if (mode !== DeltaCodec.deltaMode) {
      throw new DecoderError('Delta mode is invalid')
    }

    const buffer = ByteBuf.wrapInto(patch, this.buffer)
    buffer.readerIndex = 1
    this.reader.begin(buffer, patch.length)

    try {
      const mask =
        this.maskWidth === 1
          ? this.reader.uint8()
          : this.maskWidth === 2
            ? this.reader.uint16()
            : this.reader.uint32()
      if ((mask & ~this.validMask) !== 0) {
        throw new DecoderError('Delta mask is invalid')
      }

      let packet: P
      if (this.applier !== null) {
        packet = this.applier(base, mask, this.shape, this.reader)
      } else if (this.maker !== null) {
        const baseRecord = base as Readonly<Record<string, unknown>>
        const entries = this.entries
        const count = entries.length
        const values = this.scratch ?? new Array<unknown>(count)

        try {
          for (let index = 0; index < count; index++) {
            const entry = entries[index]
            if (entry === undefined) continue

            values[index] =
              (mask & (1 << index)) !== 0
                ? this.shape.readField(index, this.reader)
                : baseRecord[entry.name]
          }

          if (this.reader.remaining !== 0) {
            throw new DecoderError('Packet has bytes left over')
          }

          packet = new this.maker(...values)
        } finally {
          values.fill(undefined)
        }
      } else {
        const baseRecord = base as Readonly<Record<string, unknown>>
        const entries = this.entries
        const count = entries.length
        const values: Record<string, unknown> = {}
        for (let index = 0; index < count; index++) {
          const entry = entries[index]
          if (entry === undefined) continue

          values[entry.name] =
            (mask & (1 << index)) !== 0
              ? this.shape.readField(index, this.reader)
              : baseRecord[entry.name]
        }

        if (this.reader.remaining !== 0) {
          throw new DecoderError('Packet has bytes left over')
        }

        packet = this.type.from(values)
      }

      const typeConstructor: unknown = this.type
      const trustedBase =
        typeof typeConstructor === 'function' && base instanceof typeConstructor
      const reason = trustedBase
        ? this.type.schema.breach(packet)
        : this.type.schema.refusal(packet)
      if (reason !== null) throw new DecoderError(reason)

      return packet
    } finally {
      this.reader.reset()
      buffer.clearBacking()
    }
  }

  /**
   * Builds a fresh packet instance by overlaying partial field changes onto a base state
   * @param base current packet state
   * @param changes partial field overrides
   */
  public merge(base: P, changes: Partial<P>): P {
    if (this.merger !== null) return this.merger(base, changes)

    const baseRecord = base as Readonly<Record<string, unknown>>
    const patchRecord = changes as Readonly<Record<string, unknown>>
    const entries = this.entries
    const count = entries.length

    if (this.maker !== null) {
      const values = this.scratch ?? new Array<unknown>(count)
      try {
        for (let index = 0; index < count; index++) {
          const entry = entries[index]
          if (entry === undefined) continue

          const name = entry.name
          const next = Object.hasOwn(patchRecord, name)
            ? patchRecord[name]
            : undefined
          values[index] = next !== undefined ? next : baseRecord[name]
        }

        return new this.maker(...values)
      } finally {
        values.fill(undefined)
      }
    }

    const values: Record<string, unknown> = {}
    for (let index = 0; index < count; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const name = entry.name
      const next = Object.hasOwn(patchRecord, name)
        ? patchRecord[name]
        : undefined
      values[name] = next !== undefined ? next : baseRecord[name]
    }

    return this.type.from(values)
  }
}
