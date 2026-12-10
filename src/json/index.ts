import { ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'

import { Compiled } from '../compiled/index.ts'
import {
  SchemaDescriber,
  type ProtocolDescription,
  type RegisteredPacket,
} from '../describe/index.ts'
import type { FieldType } from '../field/base/index.ts'
import { BigIntField } from '../field/bigint/index.ts'
import { BooleanField } from '../field/boolean/index.ts'
import { BytesField } from '../field/bytes/index.ts'
import { ChoiceField } from '../field/choice/index.ts'
import { JsonField } from '../field/json/index.ts'
import { ListField } from '../field/list/index.ts'
import { NestedField } from '../field/nested/index.ts'
import { NumberField } from '../field/number/index.ts'
import { OptionalField } from '../field/optional/index.ts'
import { QuantizedField } from '../field/quantized/index.ts'
import { TextField } from '../field/text/index.ts'
import { Arrive, Move } from '../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../handshake/packets/index.ts'
import type { InvalidOptions } from '../invalid/index.ts'
import { Packet } from '../packet/index.ts'
import type { Role } from '../protocol/index.ts'
import { RpcReply, RpcRequest } from '../rpc/packets/index.ts'
import type { SchemaType } from '../schema/index.ts'
import { TextProtocol, type TextFraming } from '../text/protocol/index.ts'
import { TreeShape, type TreeStyle, type UnknownFields } from '../tree/index.ts'

/**
 * Inline check and JSON snippet for one field
 */
type FieldSnippet = {
  /**
   * Validation statement
   */
  readonly check: string

  /**
   * JSON value expression
   */
  readonly emit: string
}

/**
 * Turns one packet straight into its JSON string
 */
type Formatter = (packet: object) => string

/**
 * Upper bound on bytes a packet's JSON frame takes, or -1
 */
type ByteBound = (packet: object) => number

/**
 * Writes a canonical JSON packet and delimiter straight into bytes, or -1
 */
type ByteWriter = (packet: object, target: Uint8Array, offset: number) => number

/**
 * Compiled direct byte bound and writer pair
 */
type FastBytes = {
  /**
   * Upper bound on bytes the frame takes, or -1
   */
  readonly bound: ByteBound

  /**
   * Writes the JSON frame straight into bytes, or -1
   */
  readonly write: ByteWriter
}

/**
 * Reads a canonical JSON packet straight off raw bytes, or null
 */
type ByteReader = (
  bytes: Uint8Array,
  start: number,
  end: number,
) => object | null

/**
 * Reads UTF-8 bytes from a range of a byte array
 */
type Utf8Slice = (this: Uint8Array, start?: number, end?: number) => string

/**
 * Where Bun keeps its UTF-8 decoder
 */
type Utf8Source = {
  /**
   * Decodes a byte slice as UTF-8
   */
  readonly utf8Slice: Utf8Slice

  /**
   * Decodes an ASCII or Latin-1 byte slice directly
   */
  readonly latin1Slice: Utf8Slice
}

/**
 * Shared state while compiling a JSON byte reader
 */
type JsonReadContext = {
  /**
   * Compiled function parameter names
   */
  readonly parameters: string[]

  /**
   * Compiled function parameter values
   */
  readonly values: unknown[]

  /**
   * Inner helper declarations for nested schemas
   */
  readonly helpers: string[]

  /**
   * Helper function name by nested schema class
   */
  readonly helperNames: Map<unknown, string>

  /**
   * Counter for unique helper names
   */
  nextHelper: number
}

/**
 * Shared state while compiling a JSON byte writer
 */
type JsonWriteContext = {
  /**
   * Bound function parameter names
   */
  readonly boundParameters: string[]

  /**
   * Bound function parameter values
   */
  readonly boundValues: unknown[]

  /**
   * Bound helper declarations for nested schemas
   */
  readonly boundHelpers: string[]

  /**
   * Write function parameter names
   */
  readonly writeParameters: string[]

  /**
   * Write function parameter values
   */
  readonly writeValues: unknown[]

  /**
   * Write helper declarations for nested schemas
   */
  readonly writeHelpers: string[]

  /**
   * Bound and write helper names by nested schema class
   */
  readonly helperNames: Map<
    unknown,
    { readonly bound: string; readonly write: string }
  >

  /**
   * Counter for unique helper names
   */
  nextHelper: number

  /**
   * Counter for unique static byte chunk names
   */
  nextChunk: number
}

/**
 * How a JSON protocol frames and tags its packets
 */
export type JsonOptions = TextFraming & {
  /**
   * Property naming each packet's type, type by default
   */
  readonly key?: string

  /**
   * Policy for undeclared fields during decode, reject by default
   */
  readonly unknownFields?: UnknownFields
}

/**
 * One packet the protocol knows
 */
type Entry = {
  /**
   * Its name on the wire
   */
  readonly name: string

  /**
   * Per-packet invalid handling override, or null
   */
  readonly invalid: InvalidOptions | null

  /**
   * Pre-encoded opening tag bytes up to the closing quote of the packet name
   */
  readonly tagBytes: Uint8Array

  /**
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>

  /**
   * Direct byte reader for canonical JSON, or null
   */
  readonly fastRead: ByteReader | null

  /**
   * Direct byte bound and writer for plain JSON, or null
   */
  readonly fastBytes: FastBytes | null

  /**
   * Direct JSON formatter, or null
   */
  readonly write: Formatter | null
}

/**
 * JSON objects tagged with their packet's name, one per line or text message
 * @class
 */
export class JsonProtocol extends TextProtocol {
  /**
   * 64 bit numbers as decimal strings and bytes as base64
   */
  private static readonly style: TreeStyle = {
    text: false,
    bigints: false,
    bytes: false,
  }

  /**
   * Text that needs no JSON escaping
   */
  private static readonly plainText: RegExp =
    /^[\u0020-\u0021\u0023-\u005b\u005d-\ud7ff\ue000-\ufffd]*$/

  /**
   * Encodes static wire tags once
   */
  private static readonly textEncoder: TextEncoder = new TextEncoder()

  /**
   * Largest reusable scratch buffer kept on the protocol
   */
  private static readonly maxScratch: number = 64 * 1024

  /**
   * Deepest nesting allowed in incoming JSON
   */
  private static readonly deepest: number = 256

  /**
   * Bun's native Latin-1 slice reader for 7-bit ASCII text
   */
  private static readonly latin1Slice: Utf8Slice = (
    Buffer.prototype as Utf8Source
  ).latin1Slice

  /**
   * Property naming each packet's type
   */
  private readonly key: string

  /**
   * Leaf and unknown-field decoding style for this protocol
   */
  private readonly treeStyle: TreeStyle

  /**
   * Pre-encoded prefix up to the opening quote of the packet name
   */
  private readonly prefixBytes: Uint8Array

  /**
   * Packets by name
   */
  private readonly names: Map<string, Entry>

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, Entry>

  /**
   * Registered packet metadata in registration order
   */
  private readonly registered: RegisteredPacket[]

  /**
   * Every packet compiled so far, nested ones included
   */
  private readonly shapes: Map<unknown, TreeShape<unknown>>

  /**
   * Last packet name parsed, or null
   */
  private lastName: string | null

  /**
   * Entry for the last packet name parsed, or null
   */
  private lastNamed: Entry | null

  /**
   * Tag bytes for the last packet read off raw bytes, or null
   */
  private lastTagBytes: Uint8Array | null

  /**
   * Entry for the last packet read off raw bytes, or null
   */
  private lastFastNamed: Entry | null

  /**
   * Last packet class formatted, or null
   */
  private lastType: unknown

  /**
   * Entry for the last packet class formatted, or null
   */
  private lastTyped: Entry | null

  /**
   * Entry found by the last direct measure, or null
   */
  private measuredEntry: Entry | null

  /**
   * Reusable scratch buffer for direct encode calls
   */
  private scratch: Uint8Array

  /**
   * Packet whose last direct write declined, or null
   */
  private bypassFor: unknown

  /**
   * @param options framing and tag
   * @param key property naming each packet's type
   */
  private constructor(
    options: JsonOptions,
    key: string,
    unknownFields: UnknownFields,
  ) {
    super(options, 'line')

    this.key = key
    this.treeStyle =
      unknownFields === 'strip'
        ? { ...JsonProtocol.style, unknownFields: 'strip' }
        : JsonProtocol.style
    this.prefixBytes = JsonProtocol.textEncoder.encode(
      `{${JSON.stringify(key)}:"`,
    )
    this.names = new Map<string, Entry>()
    this.types = new Map<unknown, Entry>()
    this.registered = []
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.lastName = null
    this.lastNamed = null
    this.lastTagBytes = null
    this.lastFastNamed = null
    this.lastType = null
    this.lastTyped = null
    this.measuredEntry = null
    this.scratch = new Uint8Array(512)
    this.bypassFor = null
  }

  /**
   * A protocol with no packets yet
   * @param options framing and tag
   */
  public static of(options: JsonOptions = {}): JsonProtocol {
    const key = options.key ?? 'type'
    if (
      key.length === 0 ||
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype'
    ) {
      throw new Error('Key is invalid')
    }

    const unknownFields = options.unknownFields ?? 'reject'
    if (!['reject', 'strip'].includes(unknownFields)) {
      throw new Error('Unknown fields policy is invalid')
    }

    return new JsonProtocol(options, key, unknownFields)
  }

  /**
   * Adds the handshake packets under names of their own
   */
  protected override reserve(): void {
    this.add<Hello>('_hello', Hello, 'client')
      .add<Welcome>('_welcome', Welcome, 'server')
      .add<Refused>('_refused', Refused, 'server')
  }

  /**
   * Adds the move and arrive packets under names of their own
   */
  protected override reserveMoves(): void {
    this.add<Move>('_move', Move, 'server').add<Arrive>(
      '_arrive',
      Arrive,
      'client',
    )
  }

  /**
   * Adds the RPC envelope packets under names of their own
   */
  protected override reserveRpc(): void {
    this.add<RpcRequest>('_req', RpcRequest).add<RpcReply>('_res', RpcReply)
  }

  /**
   * Adds a packet under its name
   * @param name its tag on the wire
   * @param type the packet class
   * @param sender the end that sends it, or null for both
   */
  public add<P extends object>(
    name: string,
    type: SchemaType<P>,
    sender: Role | null = null,
  ): this {
    const reads = sender !== this.role
    const writes = sender === null || sender === this.role
    const reason = this.clash(name, type, reads, writes)
    if (reason !== null) throw new Error(reason)

    const shape = TreeShape.of<P>(type, this.treeStyle, this.shapes)
    const entry: Entry = {
      name,
      invalid: type.schema.invalid,
      tagBytes: JsonProtocol.textEncoder.encode(
        `{${JSON.stringify(this.key)}:${JSON.stringify(name)}`,
      ),
      shape,
      fastRead: reads ? JsonProtocol.compileByteReader(type) : null,
      fastBytes: writes
        ? JsonProtocol.compileByteWriter(this.key, name, this.delimiter, type)
        : null,
      write: writes
        ? JsonProtocol.compileFormatter(this.key, name, type)
        : null,
    }
    if (reads) {
      this.names.set(name, entry)
      this.noteInvalidOverride(entry.invalid)
    }

    if (writes) this.types.set(type, entry)
    this.registered.push({ id: name, type, sender })

    return this
  }

  /**
   * Structured introspection summary of this protocol and its packets
   */
  public override describe(): ProtocolDescription {
    return SchemaDescriber.describeProtocol(
      'json',
      this.role,
      this.maxFrameLength,
      this.handshake !== null,
      this.handoff !== null,
      this.calls !== null,
      this.registered,
    )
  }

  /**
   * The bytes a packet takes on a stream, delimiter included, or null
   * @param packet what's being sent
   */
  public override encode(packet: unknown): Uint8Array | null {
    const bypassed = this.bypassFor === packet
    this.bypassFor = null
    if (!bypassed) {
      const entry = this.entryForWrite(packet)
      const fast = entry?.fastBytes ?? null
      if (fast !== null) {
        const room = fast.bound(packet as object)
        if (room >= 0 && room <= 3 * this.maxFrameLength + 64) {
          const scratch = this.ensureScratch(room)
          const written = fast.write(packet as object, scratch, 0)
          if (written >= 0) {
            if (written - 1 > this.maxFrameLength) {
              throw new EncoderError('Packet is too large')
            }

            const copy = new Uint8Array(written)
            ByteBuf.copyBytes(scratch, 0, copy, 0, written)
            return copy
          }
        }
      }
    }

    return super.encode(packet)
  }

  /**
   * A packet's JSON bytes without its delimiter, or null
   * @param packet what's being sent
   */
  public override encodeBody(packet: unknown): Uint8Array | null {
    const entry = this.entryForWrite(packet)
    const fast = entry?.fastBytes ?? null
    if (fast !== null) {
      const room = fast.bound(packet as object)
      if (room >= 0 && room <= 3 * this.maxFrameLength + 64) {
        const scratch = this.ensureScratch(room)
        const written = fast.write(packet as object, scratch, 0)
        if (written > 0) {
          const size = written - 1
          if (size > this.maxFrameLength) {
            throw new EncoderError('Packet is too large')
          }

          const copy = new Uint8Array(size)
          ByteBuf.copyBytes(scratch, 0, copy, 0, size)
          return copy
        }
      }
    }

    return super.encodeBody(packet)
  }

  /**
   * Most bytes a packet takes written straight in, or -1
   * @param packet what's being sent
   */
  public override measure(packet: unknown): number {
    const bypassed = this.bypassFor === packet
    this.bypassFor = null
    if (!bypassed) {
      const entry = this.entryForWrite(packet)
      const fast = entry?.fastBytes ?? null
      if (fast !== null) {
        const room = fast.bound(packet as object)
        if (room >= 0 && room <= 3 * this.maxFrameLength + 64) {
          this.measuredEntry = entry
          return room
        }
      }
    }

    this.measuredEntry = null
    return super.measure(packet)
  }

  /**
   * Writes a packet and its delimiter straight into a byte array, or -1
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public override write(
    packet: unknown,
    target: Uint8Array,
    offset: number,
  ): number {
    const entry = this.measuredEntry
    this.measuredEntry = null
    const fast = entry?.fastBytes ?? null
    if (fast !== null) {
      const written = fast.write(packet as object, target, offset)
      if (written < 0) {
        this.bypassFor = packet
        return -1
      }

      if (written - 1 > this.maxFrameLength) {
        throw new EncoderError('Packet is too large')
      }

      return written
    }

    return super.write(packet, target, offset)
  }

  /**
   * Reads a canonical JSON packet straight off raw bytes, or null
   * @param bytes backing array
   * @param start first byte of the packet
   * @param end index just past the packet
   */
  protected override parseBytes(
    bytes: Uint8Array,
    start: number,
    end: number,
  ): object | null {
    if (start >= end || bytes[start] !== 0x7b) return null

    const lastTag = this.lastTagBytes
    let at: number
    let entry: Entry | null
    if (
      lastTag !== null &&
      start + lastTag.length < end &&
      JsonProtocol.matches(bytes, start, lastTag)
    ) {
      entry = this.lastFastNamed
      at = start + lastTag.length
    } else {
      const prefix = this.prefixBytes
      if (
        start + prefix.length >= end ||
        !JsonProtocol.matches(bytes, start, prefix)
      ) {
        return null
      }

      at = start + prefix.length
      let close = at
      while (close < end) {
        const byte = bytes[close] ?? 0
        if (byte === 0x22) break
        if (byte === 0x5c || byte < 0x20) return null

        close += 1
      }

      if (close >= end) return null

      const name = JsonProtocol.utf8Slice.call(bytes, at, close)
      entry = this.names.get(name) ?? null
      if (entry !== null) {
        this.lastTagBytes = entry.tagBytes
        this.lastFastNamed = entry
      }

      at = close + 1
    }

    const fast = entry?.fastRead ?? null
    if (fast === null) return null

    return fast(bytes, at, end)
  }

  /**
   * Reads one packet's JSON
   * @param text the packet without its delimiter
   */
  protected parse(text: string): object {
    JsonField.scan(text, JsonProtocol.deepest, 'Packet is too deep')

    const raw: unknown = JSON.parse(text)
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new DecoderError('Packet is invalid')
    }

    const record = raw as Record<string, unknown>
    const name = record[this.key]
    if (typeof name !== 'string') throw new DecoderError('Packet is unknown')

    let entry: Entry | null
    if (name === this.lastName) {
      entry = this.lastNamed
    } else {
      entry = this.names.get(name) ?? null
      this.lastName = name
      this.lastNamed = entry
    }

    if (entry === null) throw new DecoderError('Packet is unknown')

    if (entry.invalid !== null) {
      try {
        return entry.shape.readPlain(record, this.key)
      } catch (error) {
        this.markFailurePolicy(entry.invalid)
        throw error
      }
    }

    return entry.shape.readPlain(record, this.key)
  }

  /**
   * Resolves a packet's invalid-packet override from raw JSON bytes, or null
   * @param raw offending frame bytes
   */
  protected override packetInvalid(raw: Uint8Array): InvalidOptions | null {
    try {
      const text = JsonProtocol.utf8Slice.call(raw, 0, raw.length).trim()
      JsonField.scan(text, JsonProtocol.deepest, 'Packet is too deep')

      const parsed: unknown = JSON.parse(text)
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        return null
      }

      const name = (parsed as Record<string, unknown>)[this.key]
      if (typeof name !== 'string') return null

      return this.names.get(name)?.invalid ?? null
    } catch {
      return null
    }
  }

  /**
   * One packet's JSON, or null for anything else
   * @param packet what's being sent
   */
  protected format(packet: unknown): string | null {
    const entry = this.entryForWrite(packet)
    if (entry === null) return null
    if (entry.write !== null) return entry.write(packet as object)

    const target: Record<string, unknown> = { [this.key]: entry.name }
    entry.shape.write(packet as object, target)
    return JSON.stringify(target)
  }

  /**
   * Entry a packet is written under, or null
   * @param packet what's being sent
   */
  private entryForWrite(packet: unknown): Entry | null {
    if (typeof packet !== 'object' || packet === null) return null

    const type: unknown = packet.constructor
    if (type === this.lastType) return this.lastTyped

    const entry = this.types.get(type) ?? null
    this.lastType = type
    this.lastTyped = entry
    return entry
  }

  /**
   * Scratch buffer large enough for a direct encode, capped for retention
   * @param size bytes needed
   */
  private ensureScratch(size: number): Uint8Array {
    if (size <= this.scratch.length) return this.scratch
    if (size > JsonProtocol.maxScratch) return new Uint8Array(size)

    this.scratch = new Uint8Array(
      Math.min(
        JsonProtocol.maxScratch,
        Math.max(size, this.scratch.length * 2),
      ),
    )
    return this.scratch
  }

  /**
   * Compiles a direct JSON string builder for schemas of primitive fields, or null
   * @param tag property naming the packet's type
   * @param name the packet's wire name
   * @param type the packet class
   */
  private static compileFormatter<P>(
    tag: string,
    name: string,
    type: SchemaType<P>,
  ): Formatter | null {
    const schema = type.schema
    const entries = schema.entries
    const parameters: string[] = ['schema', 'Failure', 'plainText']
    const values: unknown[] = [schema, EncoderError, JsonProtocol.plainText]
    const checks: string[] =
      schema.rules.length > 0
        ? [
            'const reason = schema.breach(packet)',
            'if (reason !== null) throw new Failure(reason)',
          ]
        : []
    const parts: string[] = []
    let literal = `{${JSON.stringify(tag)}:${JSON.stringify(name)}`

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      const fieldName = `f${String(index)}`
      const compiled = JsonProtocol.inlineField(
        entry.field,
        valueName,
        fieldName,
      )
      if (compiled === null) return null

      parameters.push(fieldName)
      values.push(entry.field)
      checks.push(`const ${valueName} = packet[${Compiled.key(entry.name)}]`)
      checks.push(compiled.check)
      literal += `,${JSON.stringify(entry.name)}:`
      parts.push(JSON.stringify(literal))
      parts.push(compiled.emit)
      literal = ''
    }

    parts.push(JSON.stringify(`${literal}}`))

    return Compiled.build<Formatter>(
      parameters,
      values,
      [
        'return function format(packet) {',
        ...checks,
        `return ${parts.join(' + ')}`,
        '}',
      ].join('\n'),
    )
  }

  /**
   * Compiles a canonical JSON byte reader for supported schemas, or null
   * @param type the packet class
   */
  private static compileByteReader<P>(type: SchemaType<P>): ByteReader | null {
    const schema = type.schema
    if (schema.rules.length > 0) return null

    const entries = schema.entries
    const maker = Packet.maker<P>(type)
    const parameters: string[] = ['type', 'utf8Slice', 'latin1Slice']
    const values: unknown[] = [
      type,
      JsonProtocol.utf8Slice,
      JsonProtocol.latin1Slice,
    ]
    if (maker !== null) {
      parameters.push('make')
      values.push(maker)
    }

    const context: JsonReadContext = {
      parameters,
      values,
      helpers: [],
      helperNames: new Map<unknown, string>(),
      nextHelper: 0,
    }
    const steps: string[] = []
    const fields: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      if (field.rules.length > 0) return null

      const valueName = `v${String(index)}`
      const tag = String(index)
      const keyBytes = JsonProtocol.textEncoder.encode(
        `,${JSON.stringify(entry.name)}:`,
      )
      if (field instanceof OptionalField) {
        const innerStep = JsonProtocol.emitReadValue(
          field.inner,
          valueName,
          `${tag}_o`,
          'object',
          context,
        )
        if (innerStep === null) return null

        steps.push(
          `let ${valueName} = null`,
          `if (${JsonProtocol.emitByteCondition(keyBytes)}) {`,
          `at += ${String(keyBytes.length)}`,
          `if (at + 4 <= end && bytes[at] === 110 && bytes[at + 1] === 117 && bytes[at + 2] === 108 && bytes[at + 3] === 108) { at += 4 }`,
          'else {',
          innerStep,
          '}',
          '}',
        )
      } else {
        const valueStep = JsonProtocol.emitReadValue(
          field,
          valueName,
          tag,
          'object',
          context,
        )
        if (valueStep === null) return null

        steps.push(
          JsonProtocol.emitByteMatch(keyBytes),
          `let ${valueName}`,
          valueStep,
        )
      }

      fields.push(`${Compiled.key(entry.name)}: ${valueName}`)
      args.push(valueName)
    }

    steps.push('if (at !== end - 1 || bytes[at] !== 0x7d) return null')
    steps.push(
      maker === null
        ? `return type.from({ ${fields.join(', ')} })`
        : `return new make(${args.join(', ')})`,
    )

    const preamble =
      context.helpers.length > 0
        ? ['let at = start', 'let depth = 0', ...context.helpers]
        : ['let at = start']
    return Compiled.build<ByteReader>(
      parameters,
      values,
      [
        'return function readBytes(bytes, start, end) {',
        ...preamble,
        ...steps,
        '}',
      ].join('\n'),
    )
  }

  /**
   * Statements reading one JSON value into an already-declared variable, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param container enclosing delimiter context
   * @param context compilation state
   */
  private static emitReadValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    container: 'object' | 'array',
    context: JsonReadContext,
  ): string | null {
    if (field.rules.length > 0) return null

    const endByte = container === 'object' ? 0x7d : 0x5d
    if (field instanceof NumberField) {
      return field.whole
        ? JsonProtocol.emitReadInteger(field, value, tag, endByte)
        : JsonProtocol.emitReadFloat(field, value, tag, endByte)
    }

    if (field instanceof QuantizedField) {
      const quantParam = `qf_${tag}`
      context.parameters.push(quantParam)
      context.values.push(field)
      return [
        JsonProtocol.emitReadAnyFloat(value, tag, endByte),
        `${value} = ${quantParam}.quantize(${value})`,
      ].join('\n')
    }

    if (field instanceof BooleanField) {
      return [
        `if (at + 4 <= end && bytes[at] === 116 && bytes[at + 1] === 114 && bytes[at + 2] === 117 && bytes[at + 3] === 101) { ${value} = true; at += 4 }`,
        `else if (at + 5 <= end && bytes[at] === 102 && bytes[at + 1] === 97 && bytes[at + 2] === 108 && bytes[at + 3] === 115 && bytes[at + 4] === 101) { ${value} = false; at += 5 }`,
        'else return null',
      ].join('\n')
    }

    if (field instanceof TextField && field.pattern === null) {
      return [
        'if (at >= end || bytes[at] !== 0x22) return null',
        'at += 1',
        JsonProtocol.emitReadText(field, value, tag),
      ].join('\n')
    }

    if (ChoiceField.is(field)) {
      const choiceParam = `ch_${tag}`
      context.parameters.push(choiceParam)
      context.values.push(field)
      return [
        'if (at >= end || bytes[at] !== 0x22) return null',
        'at += 1',
        `const cs_${tag} = at`,
        `let chh_${tag} = 0`,
        'while (at < end) {',
        `const cb_${tag} = bytes[at]`,
        `if (cb_${tag} === 0x22) break`,
        `if (cb_${tag} === 0x5c || cb_${tag} < 0x20) return null`,
        `chh_${tag} |= cb_${tag}`,
        'at += 1',
        '}',
        'if (at >= end) return null',
        `${value} = (chh_${tag} & 0x80) === 0 ? latin1Slice.call(bytes, cs_${tag}, at) : utf8Slice.call(bytes, cs_${tag}, at)`,
        'at += 1',
        `if (${choiceParam}.indexOf(${value}) < 0) return null`,
      ].join('\n')
    }

    if (field instanceof OptionalField) {
      const innerStep = JsonProtocol.emitReadValue(
        field.inner,
        value,
        `${tag}_o`,
        container,
        context,
      )
      if (innerStep === null) return null

      return [
        `if (at + 4 <= end && bytes[at] === 110 && bytes[at + 1] === 117 && bytes[at + 2] === 108 && bytes[at + 3] === 108) { ${value} = null; at += 4 }`,
        'else {',
        innerStep,
        '}',
      ].join('\n')
    }

    if (field instanceof ListField) {
      const itemVar = `li_${tag}`
      const itemStep = JsonProtocol.emitReadValue(
        field.item,
        itemVar,
        `${tag}_l`,
        'array',
        context,
      )
      if (itemStep === null) return null

      const maxLine =
        field.max === null
          ? ''
          : `if (${value}.length >= ${String(field.max)}) return null`
      const minLine =
        field.min === 0
          ? ''
          : `if (${value}.length < ${String(field.min)}) return null`
      return [
        'if (at >= end || bytes[at] !== 0x5b) return null',
        'at += 1',
        `${value} = []`,
        'if (at < end && bytes[at] === 0x5d) {',
        'at += 1',
        minLine,
        '} else {',
        'for (;;) {',
        maxLine,
        `let ${itemVar}`,
        itemStep,
        `${value}.push(${itemVar})`,
        'if (at >= end) return null',
        'if (bytes[at] === 0x2c) { at += 1; continue }',
        'if (bytes[at] === 0x5d) { at += 1; break }',
        'return null',
        '}',
        minLine,
        '}',
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    }

    if (field instanceof NestedField) {
      let helper = context.helperNames.get(field.type)
      if (helper === undefined) {
        const nestedSchema = field.type.schema
        if (nestedSchema.rules.length > 0) return null

        const helperId = context.nextHelper++
        helper = `rn_${String(helperId)}`
        context.helperNames.set(field.type, helper)

        const nestedMaker = Packet.maker<unknown>(field.type)
        const typeParam = `nt_${String(helperId)}`
        const makerParam = `nm_${String(helperId)}`
        context.parameters.push(typeParam)
        context.values.push(field.type)
        if (nestedMaker !== null) {
          context.parameters.push(makerParam)
          context.values.push(nestedMaker)
        }

        const nestedSteps: string[] = [
          `if (depth >= ${String(JsonProtocol.deepest)}) return null`,
          'if (at >= end || bytes[at] !== 0x7b) return null',
          'at += 1',
          'depth += 1',
          `let sep_${String(helperId)} = false`,
        ]
        const nestedFields: string[] = []
        const nestedArgs: string[] = []
        for (let index = 0; index < nestedSchema.entries.length; index++) {
          const entry = nestedSchema.entries[index]
          if (entry === undefined) continue

          const subField = entry.field
          if (subField.rules.length > 0) return null

          const fieldVar = `nv_${String(helperId)}_${String(index)}`
          const subTag = `n${String(helperId)}_${String(index)}`
          const rawKeyBytes = JsonProtocol.textEncoder.encode(
            `${JSON.stringify(entry.name)}:`,
          )
          if (subField instanceof OptionalField) {
            const innerStep = JsonProtocol.emitReadValue(
              subField.inner,
              fieldVar,
              `${subTag}_o`,
              'object',
              context,
            )
            if (innerStep === null) return null

            const commaKeyBytes = JsonProtocol.textEncoder.encode(
              `,${JSON.stringify(entry.name)}:`,
            )
            nestedSteps.push(
              `let ${fieldVar} = null`,
              `let matched_${subTag} = false`,
              `if (sep_${String(helperId)}) {`,
              `if (${JsonProtocol.emitByteCondition(commaKeyBytes)}) { at += ${String(commaKeyBytes.length)}; matched_${subTag} = true }`,
              '} else {',
              `if (${JsonProtocol.emitByteCondition(rawKeyBytes)}) { at += ${String(rawKeyBytes.length)}; matched_${subTag} = true; sep_${String(helperId)} = true }`,
              '}',
              `if (matched_${subTag}) {`,
              'if (at + 4 <= end && bytes[at] === 110 && bytes[at + 1] === 117 && bytes[at + 2] === 108 && bytes[at + 3] === 108) { at += 4 }',
              'else {',
              innerStep,
              '}',
              '}',
            )
          } else {
            const valueStep = JsonProtocol.emitReadValue(
              subField,
              fieldVar,
              subTag,
              'object',
              context,
            )
            if (valueStep === null) return null

            nestedSteps.push(
              `if (sep_${String(helperId)}) { if (at >= end || bytes[at] !== 0x2c) return null; at += 1 } else { sep_${String(helperId)} = true }`,
              JsonProtocol.emitByteMatch(rawKeyBytes),
              `let ${fieldVar}`,
              valueStep,
            )
          }

          nestedFields.push(`${Compiled.key(entry.name)}: ${fieldVar}`)
          nestedArgs.push(fieldVar)
        }

        const build =
          nestedMaker === null
            ? `${typeParam}.from({ ${nestedFields.join(', ')} })`
            : `new ${makerParam}(${nestedArgs.join(', ')})`
        nestedSteps.push(
          'if (at >= end || bytes[at] !== 0x7d) return null',
          'at += 1',
          'depth -= 1',
          `return ${build}`,
        )
        context.helpers.push(
          [`function ${helper}() {`, ...nestedSteps, '}'].join('\n'),
        )
      }

      return `${value} = ${helper}()\nif (${value} === null) return null`
    }

    return null
  }

  /**
   * Compiles a direct JSON byte sizer and writer for supported schemas, or null
   * @param tag property naming the packet's type
   * @param name the packet's wire name
   * @param delimiter trailing frame byte
   * @param type the packet class
   */
  private static compileByteWriter<P>(
    tag: string,
    name: string,
    delimiter: number,
    type: SchemaType<P>,
  ): FastBytes | null {
    const schema = type.schema
    if (schema.rules.length > 0) return null

    const entries = schema.entries
    const context: JsonWriteContext = {
      boundParameters: [],
      boundValues: [],
      boundHelpers: [],
      writeParameters: ['Failure', 'plainText', 'utf8Write'],
      writeValues: [
        EncoderError,
        JsonProtocol.plainText,
        TextProtocol.utf8Write,
      ],
      writeHelpers: [],
      helperNames: new Map<
        unknown,
        { readonly bound: string; readonly write: string }
      >(),
      nextHelper: 0,
      nextChunk: 0,
    }
    const boundSteps: string[] = []
    const writeSteps: string[] = []
    let fixed = 0

    const opening = JsonProtocol.textEncoder.encode(
      `{${JSON.stringify(tag)}:${JSON.stringify(name)}`,
    )
    fixed += opening.length
    writeSteps.push(...JsonProtocol.emitStaticLiteral(opening, context))

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      if (field.rules.length > 0) return null

      const key = Compiled.key(entry.name)
      const valueName = `v${String(index)}`
      const tagName = String(index)
      const keyBytes = JsonProtocol.textEncoder.encode(
        `,${JSON.stringify(entry.name)}:`,
      )
      if (field instanceof OptionalField) {
        const inner = JsonProtocol.emitWriteValue(
          field.inner,
          valueName,
          `${tagName}_o`,
          'size',
          '-1',
          context,
        )
        if (inner === null) return null

        boundSteps.push(
          `const ${valueName} = packet[${key}]`,
          `if (${valueName} !== null) {`,
          `size += ${String(keyBytes.length + inner.fixed)}`,
          ...inner.bound,
          '}',
        )
        writeSteps.push(
          `const ${valueName} = packet[${key}]`,
          `if (${valueName} !== null) {`,
          ...JsonProtocol.emitStaticLiteral(keyBytes, context),
          ...inner.write,
          '}',
        )
      } else {
        const step = JsonProtocol.emitWriteValue(
          field,
          valueName,
          tagName,
          'size',
          '-1',
          context,
        )
        if (step === null) return null

        fixed += keyBytes.length + step.fixed
        if (step.bound.length > 0) {
          boundSteps.push(`const ${valueName} = packet[${key}]`, ...step.bound)
        }

        writeSteps.push(
          `const ${valueName} = packet[${key}]`,
          ...JsonProtocol.emitStaticLiteral(keyBytes, context),
          ...step.write,
        )
      }
    }

    const closing = JsonProtocol.textEncoder.encode(
      `}${delimiter === 0x0a ? '\n' : '\0'}`,
    )
    fixed += closing.length
    writeSteps.push(...JsonProtocol.emitStaticLiteral(closing, context))
    writeSteps.push('return at - offset')

    const boundPreamble =
      context.boundHelpers.length > 0
        ? [
            `let size = ${String(fixed)}`,
            'let depth = 0',
            ...context.boundHelpers,
          ]
        : [`let size = ${String(fixed)}`]
    const writePreamble =
      context.writeHelpers.length > 0
        ? ['let at = offset', 'let depth = 0', ...context.writeHelpers]
        : ['let at = offset']

    const bound = Compiled.build<ByteBound>(
      context.boundParameters,
      context.boundValues,
      [
        'return function bound(packet) {',
        ...boundPreamble,
        ...boundSteps,
        'return size',
        '}',
      ].join('\n'),
    )
    const write = Compiled.build<ByteWriter>(
      context.writeParameters,
      context.writeValues,
      [
        'return function writeBytes(packet, target, offset) {',
        ...writePreamble,
        ...writeSteps,
        '}',
      ].join('\n'),
    )

    return { bound, write }
  }

  /**
   * Statements bounding and writing one JSON field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name for bound steps
   * @param failReturn expression returned on escape fallback
   * @param context compilation state
   */
  private static emitWriteValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    failReturn: string,
    context: JsonWriteContext,
  ): {
    readonly fixed: number
    readonly bound: string[]
    readonly write: string[]
  } | null {
    if (field.rules.length > 0) return null

    const fieldName = `f_${tag}`
    const bindWriteField = (): void => {
      context.writeParameters.push(fieldName)
      context.writeValues.push(field)
    }

    if (field instanceof NumberField) {
      bindWriteField()
      const min = String(field.min)
      const max = String(field.max)
      if (!field.whole) {
        return {
          fixed: 25,
          bound: [],
          write: [
            `if (typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
            `const fs_${tag} = String(${value})`,
            `for (let fi_${tag} = 0; fi_${tag} < fs_${tag}.length; fi_${tag}++) target[at++] = fs_${tag}.charCodeAt(fi_${tag})`,
          ],
        }
      }

      const check =
        field.kind === 'uint32'
          ? `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
          : field.kind === 'varint' || field.kind === 'varuint'
            ? `typeof ${value} !== 'number' || !Number.isInteger(${value}) || ${value} < ${min} || ${value} > ${max}`
            : `typeof ${value} !== 'number' || (${value} | 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
      const maxLen = Math.max(
        String(field.min).length,
        String(field.max).length,
      )
      const digits =
        field.min < 0
          ? [
              `let nu_${tag} = ${value}`,
              `if (nu_${tag} < 0) { target[at++] = 0x2d; nu_${tag} = -nu_${tag} }`,
              ...JsonProtocol.emitWriteUint(`nu_${tag}`, tag),
            ]
          : JsonProtocol.emitWriteUint(value, tag)
      return {
        fixed: maxLen,
        bound: [],
        write: [
          `if (${check}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
          ...digits,
        ],
      }
    }

    if (field instanceof QuantizedField) {
      bindWriteField()
      return {
        fixed: 25,
        bound: [],
        write: [
          `if (typeof ${value} !== 'number' || !Number.isFinite(${value})) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
          `const fs_${tag} = String(${fieldName}.quantize(${value}))`,
          `for (let fi_${tag} = 0; fi_${tag} < fs_${tag}.length; fi_${tag}++) target[at++] = fs_${tag}.charCodeAt(fi_${tag})`,
        ],
      }
    }

    if (field instanceof BooleanField) {
      bindWriteField()
      return {
        fixed: 5,
        bound: [],
        write: [
          `if (typeof ${value} !== 'boolean') throw new Failure(${fieldName}.refusal(${value}) ?? 'Boolean is invalid')`,
          `if (${value}) { target[at] = 116; target[at + 1] = 114; target[at + 2] = 117; target[at + 3] = 101; at += 4 }`,
          `else { target[at] = 102; target[at + 1] = 97; target[at + 2] = 108; target[at + 3] = 115; target[at + 4] = 101; at += 5 }`,
        ],
      }
    }

    if (field instanceof TextField && field.pattern === null) {
      bindWriteField()
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      return {
        fixed: 2,
        bound: [
          `if (typeof ${value} !== 'string') return -1`,
          `${sizeVar} += 3 * ${value}.length`,
        ],
        write: [
          `if (${checks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Text is invalid')`,
          'target[at++] = 0x22',
          `const sl_${tag} = ${value}.length`,
          `if (sl_${tag} > 0) {`,
          `if (sl_${tag} <= 256) {`,
          `const as_${tag} = at`,
          `let ac_${tag} = true`,
          `for (let i_${tag} = 0; i_${tag} < sl_${tag}; i_${tag}++) {`,
          `const c_${tag} = ${value}.charCodeAt(i_${tag})`,
          `if (c_${tag} < 0x20 || c_${tag} === 0x22 || c_${tag} === 0x5c) return ${failReturn}`,
          `if (c_${tag} >= 0x80) { ac_${tag} = false; at = as_${tag}; break }`,
          `target[at++] = c_${tag}`,
          '}',
          `if (!ac_${tag}) {`,
          `if (!plainText.test(${value})) return ${failReturn}`,
          `at += utf8Write.call(target, ${value}, at, 3 * sl_${tag})`,
          '}',
          '} else {',
          `if (!plainText.test(${value})) return ${failReturn}`,
          `at += utf8Write.call(target, ${value}, at, 3 * sl_${tag})`,
          '}',
          '}',
          'target[at++] = 0x22',
        ],
      }
    }

    if (ChoiceField.is(field)) {
      let maxLength = 0
      for (const choice of field.names) {
        if (!JsonProtocol.plainText.test(choice)) return null
        const length = Buffer.byteLength(choice)
        if (length > maxLength) maxLength = length
      }

      bindWriteField()
      return {
        fixed: 2 + maxLength,
        bound: [],
        write: [
          `if (typeof ${value} !== 'string' || ${fieldName}.indexOf(${value}) < 0) throw new Failure('Choice is unknown')`,
          'target[at++] = 0x22',
          `at += utf8Write.call(target, ${value}, at, 3 * ${value}.length)`,
          'target[at++] = 0x22',
        ],
      }
    }

    if (field instanceof OptionalField) {
      const inner = JsonProtocol.emitWriteValue(
        field.inner,
        value,
        `${tag}_o`,
        sizeVar,
        failReturn,
        context,
      )
      if (inner === null) return null

      return {
        fixed: 0,
        bound: [
          `if (${value} === null) { ${sizeVar} += 4 } else {`,
          `${sizeVar} += ${String(inner.fixed)}`,
          ...inner.bound,
          '}',
        ],
        write: [
          `if (${value} === null) { target[at] = 110; target[at + 1] = 117; target[at + 2] = 108; target[at + 3] = 108; at += 4 } else {`,
          ...inner.write,
          '}',
        ],
      }
    }

    if (field instanceof ListField) {
      const itemVar = `li_${tag}`
      const inner = JsonProtocol.emitWriteValue(
        field.item,
        itemVar,
        `${tag}_l`,
        sizeVar,
        failReturn,
        context,
      )
      if (inner === null) return null

      bindWriteField()
      const listChecks = [`!Array.isArray(${value})`]
      if (field.min > 0) {
        listChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        listChecks.push(`${value}.length > ${String(field.max)}`)
      }

      const boundLoop =
        inner.bound.length === 0
          ? [`${sizeVar} += ${value}.length * ${String(inner.fixed + 1)}`]
          : [
              `${sizeVar} += ${value}.length * ${String(inner.fixed + 1)}`,
              `for (let bi_${tag} = 0; bi_${tag} < ${value}.length; bi_${tag}++) {`,
              `const ${itemVar} = ${value}[bi_${tag}]`,
              ...inner.bound,
              '}',
            ]
      return {
        fixed: 2,
        bound: [`if (!Array.isArray(${value})) return -1`, ...boundLoop],
        write: [
          `if (${listChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'List is invalid')`,
          'target[at++] = 0x5b',
          `for (let idx_${tag} = 0; idx_${tag} < ${value}.length; idx_${tag}++) {`,
          `if (idx_${tag} > 0) target[at++] = 0x2c`,
          `const ${itemVar} = ${value}[idx_${tag}]`,
          ...inner.write,
          '}',
          'target[at++] = 0x5d',
        ],
      }
    }

    if (field instanceof NestedField) {
      let helper = context.helperNames.get(field.type)
      if (helper === undefined) {
        const nestedSchema = field.type.schema
        if (nestedSchema.rules.length > 0) return null

        const helperId = context.nextHelper++
        const boundName = `bn_${String(helperId)}`
        const writeName = `wn_${String(helperId)}`
        helper = { bound: boundName, write: writeName }
        context.helperNames.set(field.type, helper)

        const nestedBoundSteps: string[] = [
          "if (typeof packet !== 'object' || packet === null) return -1",
          `if (depth >= ${String(JsonProtocol.deepest)}) return -1`,
          'depth += 1',
        ]
        const nestedWriteSteps: string[] = [
          "if (typeof packet !== 'object' || packet === null) throw new Failure('Packet is invalid')",
          `if (depth >= ${String(JsonProtocol.deepest)}) throw new Failure('Value is too deep')`,
          'depth += 1',
          'target[at++] = 0x7b',
          `let sep_${String(helperId)} = false`,
        ]
        let nestedFixed = 2

        for (let index = 0; index < nestedSchema.entries.length; index++) {
          const entry = nestedSchema.entries[index]
          if (entry === undefined) continue

          const subField = entry.field
          if (subField.rules.length > 0) return null

          const subKey = Compiled.key(entry.name)
          const subVar = `nv_${String(helperId)}_${String(index)}`
          const subTag = `n${String(helperId)}_${String(index)}`
          const rawKeyBytes = JsonProtocol.textEncoder.encode(
            `${JSON.stringify(entry.name)}:`,
          )
          if (subField instanceof OptionalField) {
            const inner = JsonProtocol.emitWriteValue(
              subField.inner,
              subVar,
              `${subTag}_o`,
              'local',
              'false',
              context,
            )
            if (inner === null) return null

            nestedBoundSteps.push(
              `const ${subVar} = packet[${subKey}]`,
              `if (${subVar} !== null) {`,
              `local += ${String(1 + rawKeyBytes.length + inner.fixed)}`,
              ...inner.bound,
              '}',
            )
            nestedWriteSteps.push(
              `const ${subVar} = packet[${subKey}]`,
              `if (${subVar} !== null) {`,
              `if (sep_${String(helperId)}) { target[at++] = 0x2c } else { sep_${String(helperId)} = true }`,
              ...JsonProtocol.emitStaticLiteral(rawKeyBytes, context),
              ...inner.write,
              '}',
            )
          } else {
            const step = JsonProtocol.emitWriteValue(
              subField,
              subVar,
              subTag,
              'local',
              'false',
              context,
            )
            if (step === null) return null

            nestedFixed += 1 + rawKeyBytes.length + step.fixed
            if (step.bound.length > 0) {
              nestedBoundSteps.push(
                `const ${subVar} = packet[${subKey}]`,
                ...step.bound,
              )
            }

            nestedWriteSteps.push(
              `const ${subVar} = packet[${subKey}]`,
              `if (sep_${String(helperId)}) { target[at++] = 0x2c } else { sep_${String(helperId)} = true }`,
              ...JsonProtocol.emitStaticLiteral(rawKeyBytes, context),
              ...step.write,
            )
          }
        }

        nestedBoundSteps.splice(3, 0, `let local = ${String(nestedFixed)}`)
        nestedBoundSteps.push('depth -= 1', 'return local')
        nestedWriteSteps.push(
          'target[at++] = 0x7d',
          'depth -= 1',
          'return true',
        )
        context.boundHelpers.push(
          [`function ${boundName}(packet) {`, ...nestedBoundSteps, '}'].join(
            '\n',
          ),
        )
        context.writeHelpers.push(
          [`function ${writeName}(packet) {`, ...nestedWriteSteps, '}'].join(
            '\n',
          ),
        )
      }

      return {
        fixed: 0,
        bound: [
          `const nb_${tag} = ${helper.bound}(${value})`,
          `if (nb_${tag} < 0) return -1`,
          `${sizeVar} += nb_${tag}`,
        ],
        write: [`if (!${helper.write}(${value})) return ${failReturn}`],
      }
    }

    return null
  }

  /**
   * Statements writing a constant byte slice into target at at, binding large chunks
   * @param chunk constant bytes
   * @param context compilation state
   */
  private static emitStaticLiteral(
    chunk: Uint8Array,
    context: JsonWriteContext,
  ): string[] {
    const chunkName = `c${String(context.nextChunk++)}`
    if (chunk.length > 24) {
      context.writeParameters.push(chunkName)
      context.writeValues.push(chunk)
    }

    return JsonProtocol.emitStaticBytes(chunk, chunkName)
  }

  /**
   * Statements writing a constant byte slice into target at at
   * @param chunk constant bytes
   * @param name bound variable name for large chunks
   */
  private static emitStaticBytes(chunk: Uint8Array, name: string): string[] {
    const length = chunk.length
    if (length > 24) {
      return [`target.set(${name}, at)`, `at += ${String(length)}`]
    }

    const lines: string[] = []
    for (let index = 0; index < length; index++) {
      lines.push(`target[at + ${String(index)}] = ${String(chunk[index] ?? 0)}`)
    }

    lines.push(`at += ${String(length)}`)
    return lines
  }

  /**
   * Statements writing an unsigned integer as ASCII digits into target at at
   * @param value local variable holding the integer
   * @param tag suffix for helper variables
   */
  private static emitWriteUint(value: string, tag: string): string[] {
    return [
      `if (${value} < 10) { target[at++] = 48 + ${value} }`,
      `else if (${value} < 100) { const q${tag} = (${value} / 10) | 0; target[at++] = 48 + q${tag}; target[at++] = 48 + (${value} - q${tag} * 10) }`,
      `else if (${value} < 1000) { const q${tag} = (${value} / 100) | 0; const r${tag} = ${value} - q${tag} * 100; const t${tag} = (r${tag} / 10) | 0; target[at++] = 48 + q${tag}; target[at++] = 48 + t${tag}; target[at++] = 48 + (r${tag} - t${tag} * 10) }`,
      `else { let n${tag} = ${value}; const s${tag} = at; while (n${tag} >= 10) { const q${tag} = Math.floor(n${tag} / 10); target[at++] = 48 + (n${tag} - q${tag} * 10); n${tag} = q${tag} } target[at++] = 48 + n${tag}; let lo${tag} = s${tag}; let hi${tag} = at - 1; while (lo${tag} < hi${tag}) { const tmp${tag} = target[lo${tag}]; target[lo${tag}++] = target[hi${tag}]; target[hi${tag}--] = tmp${tag} } }`,
    ]
  }

  /**
   * Boolean expression checking the next bytes match a constant sequence
   * @param expected bytes to match
   */
  private static emitByteCondition(expected: Uint8Array): string {
    const length = expected.length
    const checks: string[] = [`at + ${String(length)} <= end`]
    for (let index = 0; index < length; index++) {
      checks.push(
        `bytes[at + ${String(index)}] === ${String(expected[index] ?? 0)}`,
      )
    }

    return checks.join(' && ')
  }

  /**
   * Statements checking the next bytes match a constant sequence
   * @param expected bytes to match
   */
  private static emitByteMatch(expected: Uint8Array): string {
    const length = expected.length
    const checks: string[] = [`at + ${String(length)} > end`]
    for (let index = 0; index < length; index++) {
      checks.push(
        `bytes[at + ${String(index)}] !== ${String(expected[index] ?? 0)}`,
      )
    }

    return `if (${checks.join(' || ')}) return null\nat += ${String(length)}`
  }

  /**
   * Statements reading an ASCII integer off JSON bytes into an existing variable
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param closing enclosing closing byte
   */
  private static emitReadInteger(
    field: NumberField,
    value: string,
    tag: string,
    closing: number,
  ): string {
    const min = String(field.min)
    const max = String(field.max)
    const maxDigits = Math.min(
      15,
      Math.max(String(field.max).length, String(Math.abs(field.min)).length),
    )
    const stop = `n${tag} === 0x2c || n${tag} === ${String(closing)}`
    const zeroStop = `bytes[at] !== 0x2c && bytes[at] !== ${String(closing)}`
    const lines: string[] = ['if (at >= end) return null']
    if (field.min < 0) {
      lines.push(
        `let s${tag} = false`,
        `if (bytes[at] === 0x2d) { s${tag} = true; at += 1; if (at >= end) return null }`,
      )
    }

    lines.push(
      `const d${tag} = bytes[at] - 48`,
      `if (d${tag} < 0 || d${tag} > 9) return null`,
      `${value} = d${tag}`,
      'at += 1',
      `if (d${tag} === 0) {`,
      field.min < 0
        ? `if (s${tag} || at >= end || (${zeroStop})) return null`
        : `if (at >= end || (${zeroStop})) return null`,
      '} else {',
      `let c${tag} = 1`,
      'while (at < end) {',
      `const n${tag} = bytes[at]`,
      `if (${stop}) break`,
      `const g${tag} = n${tag} - 48`,
      `if (g${tag} < 0 || g${tag} > 9) return null`,
      `if (++c${tag} > ${String(maxDigits)}) return null`,
      `${value} = ${value} * 10 + g${tag}`,
      'at += 1',
      '}',
      '}',
    )
    if (field.min < 0) lines.push(`if (s${tag}) ${value} = -${value}`)

    lines.push(`if (${value} < ${min} || ${value} > ${max}) return null`)
    return lines.join('\n')
  }

  /**
   * Statements reading a JSON floating-point number off bytes into an existing variable
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param closing enclosing closing byte
   */
  private static emitReadFloat(
    field: NumberField,
    value: string,
    tag: string,
    closing: number,
  ): string {
    const min = String(field.min)
    const max = String(field.max)
    return [
      'if (at >= end) return null',
      `const fs_${tag} = at`,
      'if (bytes[at] === 0x2d) { at += 1; if (at >= end) return null }',
      `if (bytes[at] === 48) {`,
      'at += 1',
      `} else if (bytes[at] >= 49 && bytes[at] <= 57) {`,
      'at += 1',
      'while (at < end && bytes[at] >= 48 && bytes[at] <= 57) at += 1',
      '} else return null',
      'if (at < end && bytes[at] === 0x2e) {',
      'at += 1',
      'if (at >= end || bytes[at] < 48 || bytes[at] > 57) return null',
      'while (at < end && bytes[at] >= 48 && bytes[at] <= 57) at += 1',
      '}',
      'if (at < end && (bytes[at] === 0x65 || bytes[at] === 0x45)) {',
      'at += 1',
      'if (at < end && (bytes[at] === 0x2b || bytes[at] === 0x2d)) at += 1',
      'if (at >= end || bytes[at] < 48 || bytes[at] > 57) return null',
      'while (at < end && bytes[at] >= 48 && bytes[at] <= 57) at += 1',
      '}',
      `if (at - fs_${tag} > 32 || at >= end || (bytes[at] !== 0x2c && bytes[at] !== ${String(closing)})) return null`,
      `${value} = Number(latin1Slice.call(bytes, fs_${tag}, at))`,
      `if (!Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}) return null`,
    ].join('\n')
  }

  /**
   * Statements reading any finite JSON floating-point number off bytes
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param closing enclosing closing byte
   */
  private static emitReadAnyFloat(
    value: string,
    tag: string,
    closing: number,
  ): string {
    return [
      'if (at >= end) return null',
      `const fs_${tag} = at`,
      'if (bytes[at] === 0x2d) { at += 1; if (at >= end) return null }',
      'if (bytes[at] === 48) {',
      'at += 1',
      '} else if (bytes[at] >= 49 && bytes[at] <= 57) {',
      'at += 1',
      'while (at < end && bytes[at] >= 48 && bytes[at] <= 57) at += 1',
      '} else return null',
      'if (at < end && bytes[at] === 0x2e) {',
      'at += 1',
      'if (at >= end || bytes[at] < 48 || bytes[at] > 57) return null',
      'while (at < end && bytes[at] >= 48 && bytes[at] <= 57) at += 1',
      '}',
      'if (at < end && (bytes[at] === 0x65 || bytes[at] === 0x45)) {',
      'at += 1',
      'if (at < end && (bytes[at] === 0x2b || bytes[at] === 0x2d)) at += 1',
      'if (at >= end || bytes[at] < 48 || bytes[at] > 57) return null',
      'while (at < end && bytes[at] >= 48 && bytes[at] <= 57) at += 1',
      '}',
      `if (at - fs_${tag} > 32 || at >= end || (bytes[at] !== 0x2c && bytes[at] !== ${String(closing)})) return null`,
      `${value} = Number(latin1Slice.call(bytes, fs_${tag}, at))`,
      `if (!Number.isFinite(${value})) return null`,
    ].join('\n')
  }

  /**
   * Statements reading an unescaped JSON string off bytes into an existing variable
   * @param field the text field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitReadText(
    field: TextField,
    value: string,
    tag: string,
  ): string {
    const checks: string[] = []
    if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
    if (field.max !== null) {
      checks.push(`${value}.length > ${String(field.max)}`)
    }

    return [
      `const s${tag} = at`,
      `let h${tag} = 0`,
      'while (at < end) {',
      `const b${tag} = bytes[at]`,
      `if (b${tag} === 0x22) break`,
      `if (b${tag} === 0x5c || b${tag} < 0x20) return null`,
      `h${tag} |= b${tag}`,
      'at += 1',
      '}',
      'if (at >= end) return null',
      `${value} = (h${tag} & 0x80) === 0 ? latin1Slice.call(bytes, s${tag}, at) : utf8Slice.call(bytes, s${tag}, at)`,
      'at += 1',
      ...(checks.length === 0
        ? []
        : [`if (${checks.join(' || ')}) return null`]),
    ].join('\n')
  }

  /**
   * Whether bytes at an offset match a constant array
   * @param bytes backing array
   * @param at starting offset
   * @param expected bytes to match
   */
  private static matches(
    bytes: Uint8Array,
    at: number,
    expected: Uint8Array,
  ): boolean {
    for (let index = 0; index < expected.length; index++) {
      if (bytes[at + index] !== expected[index]) return false
    }

    return true
  }

  /**
   * Inline check and JSON snippet for one primitive field, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param owner bound variable holding the field
   */
  private static inlineField(
    field: FieldType<unknown>,
    value: string,
    owner: string,
  ): FieldSnippet | null {
    if (field.rules.length > 0) return null
    if (field instanceof NumberField) {
      const min = String(field.min)
      const max = String(field.max)
      let test: string
      if (!field.whole) {
        test = `typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}`
      } else if (field.kind === 'uint32') {
        test = `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
      } else if (field.kind === 'varint' || field.kind === 'varuint') {
        test = `typeof ${value} !== 'number' || !Number.isInteger(${value}) || ${value} < ${min} || ${value} > ${max}`
      } else {
        test = `typeof ${value} !== 'number' || (${value} | 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
      }

      return {
        check: `if (${test}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        emit: value,
      }
    }

    if (field instanceof QuantizedField) {
      return {
        check: `if (typeof ${value} !== 'number' || !Number.isFinite(${value})) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        emit: `${owner}.quantize(${value})`,
      }
    }

    if (field instanceof BooleanField) {
      return {
        check: `if (typeof ${value} !== 'boolean') throw new Failure(${owner}.refusal(${value}) ?? 'Boolean is invalid')`,
        emit: `(${value} ? 'true' : 'false')`,
      }
    }

    if (field instanceof BigIntField) {
      const min = `${String(field.min)}n`
      const max = `${String(field.max)}n`
      return {
        check: `if (typeof ${value} !== 'bigint' || ${value} < ${min} || ${value} > ${max}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        emit: `('"' + ${value} + '"')`,
      }
    }

    if (field instanceof TextField && field.pattern === null) {
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      return {
        check: `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Text is invalid')`,
        emit: `(plainText.test(${value}) ? '"' + ${value} + '"' : JSON.stringify(${value}))`,
      }
    }

    if (field instanceof BytesField) {
      const checks = [`!(${value} instanceof Uint8Array)`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      return {
        check: `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Bytes are invalid')`,
        emit: `('"' + ${value}.toBase64() + '"')`,
      }
    }

    return null
  }

  /**
   * Why a packet can't go under a name, or null
   * @param name its tag on the wire
   * @param type the packet class
   * @param reads whether this end reads it
   * @param writes whether this end writes it
   */
  private clash(
    name: string,
    type: SchemaType<object>,
    reads: boolean,
    writes: boolean,
  ): string | null {
    if (name.length === 0) return 'Name is invalid'
    if (reads && this.names.has(name)) return 'Name is taken'
    if (writes && this.types.has(type)) return 'Packet is already added'

    const key = this.key
    const fields = type.schema.entries
    if (fields.some((entry: { name: string }): boolean => entry.name === key)) {
      return 'Field name is taken'
    }

    return null
  }
}
