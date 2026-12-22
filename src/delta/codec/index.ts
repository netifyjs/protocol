import { ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'

import { PacketReader } from '../../format/binary/reader/index.ts'
import { BinaryCarry } from '../../format/binary/shape/carry/index.ts'
import {
  BinaryShape,
  type DirectRead,
  type DirectWrite,
} from '../../format/binary/shape/index.ts'
import { PacketWriter } from '../../format/binary/writer/index.ts'
import type { Read } from '../../format/bytes/read/index.ts'
import { BinaryFieldReaders } from '../../format/bytes/readers/index.ts'
import type { BinaryResolver } from '../../format/bytes/resolver/index.ts'
import { BinaryTraits } from '../../format/bytes/traits/index.ts'
import type { BinaryUnit } from '../../format/bytes/unit/index.ts'
import type { Write } from '../../format/bytes/write/index.ts'
import { BinaryFieldWriters } from '../../format/bytes/writers/index.ts'
import { TransformField } from '../../field/transform/index.ts'
import { Packet } from '../../packet/index.ts'
import type { SchemaEntry, SchemaType } from '../../schema/index.ts'
import type { DeltaApplier } from '../applier/index.ts'
import type { WireCache } from '../cache/index.ts'
import type { FieldEqual } from '../comparator/index.ts'
import type { DeltaDiffer } from '../differ/index.ts'
import { FieldEquality } from '../equal/index.ts'
import type { PacketMaker } from '../maker/index.ts'
import type { DeltaMerger } from '../merger/index.ts'
import { DeltaPlan } from '../plan/index.ts'
import { DeltaWriter } from '../writer/index.ts'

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
   * Largest scratch buffer retained between non-exact snapshot encodes
   */
  private static readonly maxScratch: number = 65_536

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
   * Whether the schema owner is a constructor function
   */
  private readonly isClass: boolean

  /**
   * Whether the schema declares cross-field rules
   */
  private readonly hasSchemaRules: boolean

  /**
   * Schema entries in wire order
   */
  private readonly entries: readonly SchemaEntry[]

  /**
   * Compiled binary shape for the packet schema
   */
  private readonly shape: BinaryShape<P>

  /**
   * Compiled field readers aligned with schema entries
   */
  private readonly reads: readonly Read[]

  /**
   * Compiled sparse patch applier for plain packet subclasses, or null
   */
  private readonly applier: DeltaApplier<P> | null

  /**
   * Compiled partial overlay builder for plain packet subclasses, or null
   */
  private readonly merger: DeltaMerger<P> | null

  /**
   * Compiled unrolled diff encoder over schema fields
   */
  private readonly differ: DeltaDiffer<P>

  /**
   * Compiled direct full-snapshot reader
   */
  private readonly fastRead: DirectRead<P>

  /**
   * Compiled direct full-snapshot writer, or null
   */
  private readonly fastWrite: DirectWrite | null

  /**
   * Fixed upper byte size for a full snapshot including its mode byte, or -1
   */
  private readonly fixedRoom: number

  /**
   * Reused scratch buffer for non-exact direct full-snapshot writes
   */
  private scratch: Uint8Array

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
   * @param reads compiled field readers in schema order
   * @param writes compiled field writers in schema order
   * @param transformCaches wire caches cleared after each diff pass
   */
  private constructor(
    type: SchemaType<P>,
    shape: BinaryShape<P>,
    maskWidth: 1 | 2 | 4,
    validMask: number,
    comparators: readonly FieldEqual[],
    reads: readonly Read[],
    writes: readonly Write[],
    transformCaches: readonly WireCache[],
  ) {
    const maker = Packet.maker<P>(type) as PacketMaker<P> | null
    const applier = DeltaPlan.applier<P>(type, maker)
    const merger =
      maker === null ? null : DeltaPlan.merger<P>(type.schema.entries, maker)
    const differ = DeltaPlan.differ<P>(type.schema.entries, comparators, writes)
    const fastRead = shape.compileFastRead()
    const fastWrite = shape.compileFastPrefixedWrite(
      DeltaCodec.fullMode,
      DeltaCodec.writerLimit,
    )
    const most = BinaryTraits.packet(type).most
    const fixedRoom = most !== null && !BinaryCarry.packet(type) ? 1 + most : -1

    this.type = type
    this.isClass = typeof type === 'function'
    this.hasSchemaRules = type.schema.rules.length > 0
    this.entries = type.schema.entries
    this.shape = shape
    this.reads = reads
    this.maskWidth = maskWidth
    this.validMask = validMask
    this.applier = applier
    this.merger = merger
    this.differ = differ
    this.fastRead = fastRead
    this.fastWrite = fastWrite
    this.fixedRoom = fixedRoom
    this.scratch = new Uint8Array(0)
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

    const resolve: BinaryResolver = (
      nested: SchemaType<unknown>,
    ): BinaryUnit<unknown> => BinaryShape.of<unknown>(nested, knownShapes)
    const maskWidth: 1 | 2 | 4 = count <= 8 ? 1 : count <= 16 ? 2 : 4
    const validMask = count === 32 ? 0xffffffff : ((1 << count) - 1) >>> 0
    const seen = new Map<unknown, FieldEqual>()
    const comparators: FieldEqual[] = []
    const reads: Read[] = []
    const writes: Write[] = []
    const transformCaches: WireCache[] = []

    for (const entry of entries) {
      reads.push(BinaryFieldReaders.compile(entry.field, resolve))

      if (TransformField.is(entry.field)) {
        const cache: WireCache = {
          has: false,
          input: undefined,
          wire: undefined,
        }
        transformCaches.push(cache)
        writes.push(DeltaWriter.transform(entry.field, resolve, cache))
        comparators.push(FieldEquality.of(entry.field, seen, cache))
      } else {
        writes.push(BinaryFieldWriters.compile(entry.field, resolve))
        comparators.push(FieldEquality.of(entry.field, seen))
      }
    }

    return new DeltaCodec<P>(
      type,
      shape,
      maskWidth,
      validMask,
      comparators,
      reads,
      writes,
      transformCaches,
    )
  }

  /**
   * Encodes every schema field as a full state snapshot
   * @param state packet instance to serialise
   */
  public encodeFull(state: P): Uint8Array {
    const fast = this.fastWrite
    if (fast !== null) {
      const room =
        this.fixedRoom >= 0 ? this.fixedRoom : 1 + this.shape.bound(state)
      if (Number.isFinite(room)) {
        if (this.shape.exact) {
          if (room <= DeltaCodec.writerLimit) {
            const bytes = new Uint8Array(room)
            fast(state, bytes, 0)
            return bytes
          }
        } else if (room <= 3 * DeltaCodec.writerLimit) {
          const scratch = this.ensureScratch(room)
          const total = fast(state, scratch, 0)
          return BinaryShape.copySlice(scratch, 0, total)
        }
      }

      this.shape.forget()
    }

    this.writer.start(1)
    this.writer.put(0, 1, DeltaCodec.fullMode)
    this.shape.write(state, this.writer)
    return this.writer.copy()
  }

  /**
   * Returns a scratch buffer with at least the requested capacity
   * @param size required byte capacity
   */
  private ensureScratch(size: number): Uint8Array {
    if (size <= this.scratch.length) return this.scratch
    if (size > DeltaCodec.maxScratch) return new Uint8Array(size)

    this.scratch = new Uint8Array(
      Math.min(
        DeltaCodec.maxScratch,
        Math.max(size, this.scratch.length * 2, 256),
      ),
    )
    return this.scratch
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

    const trustedPrevious =
      this.isClass &&
      previous instanceof
        (this.type as unknown as abstract new (...args: never[]) => unknown)
    if (previous === next && trustedPrevious && !this.hasSchemaRules) {
      return null
    }

    this.writer.start(1 + this.maskWidth)
    let mask: number

    if (this.transformCaches.length > 0) {
      try {
        mask = this.differ(previous, next, trustedPrevious, this.writer)

        if (this.hasSchemaRules) {
          const breach = this.type.schema.breach(next)
          if (breach !== null) throw new EncoderError(breach)
        }
      } finally {
        this.clearTransformCaches()
      }
    } else {
      mask = this.differ(previous, next, trustedPrevious, this.writer)

      if (this.hasSchemaRules) {
        const breach = this.type.schema.breach(next)
        if (breach !== null) throw new EncoderError(breach)
      }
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

    return this.fastRead(bytes, 1, bytes.length)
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

    const header = 1 + this.maskWidth
    if (patch.length < header) throw new DecoderError('Packet is too short')

    const mask =
      this.maskWidth === 1
        ? (patch[1] ?? 0)
        : this.maskWidth === 2
          ? ((patch[1] ?? 0) << 8) | (patch[2] ?? 0)
          : (((patch[1] ?? 0) << 24) |
              ((patch[2] ?? 0) << 16) |
              ((patch[3] ?? 0) << 8) |
              (patch[4] ?? 0)) >>>
            0
    if ((mask & ~this.validMask) !== 0) {
      throw new DecoderError('Delta mask is invalid')
    }

    let packet: P
    if (this.applier !== null) {
      packet = this.applier(base, mask, patch, header, patch.length)
    } else {
      const buffer = ByteBuf.wrapInto(patch, this.buffer)
      buffer.readerIndex = header
      this.reader.begin(buffer, patch.length)

      try {
        const baseRecord = base as Readonly<Record<string, unknown>>
        const entries = this.entries
        const count = entries.length
        const values: Record<string, unknown> = {}
        for (let index = 0; index < count; index++) {
          const entry = entries[index]
          const read = this.reads[index]
          if (entry === undefined || read === undefined) continue

          values[entry.name] =
            (mask & (1 << index)) !== 0
              ? read(this.reader)
              : baseRecord[entry.name]
        }

        if (this.reader.remaining !== 0) {
          throw new DecoderError('Packet has bytes left over')
        }

        packet = this.type.from(values)
      } finally {
        this.reader.reset()
        buffer.clearBacking()
      }
    }

    const trustedBase =
      this.isClass &&
      base instanceof
        (this.type as unknown as abstract new (...args: never[]) => unknown)
    const reason = trustedBase
      ? this.hasSchemaRules
        ? this.type.schema.breach(packet)
        : null
      : this.type.schema.refusal(packet)
    if (reason !== null) throw new DecoderError(reason)

    return packet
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
