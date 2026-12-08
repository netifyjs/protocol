import { ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'

import { Compiled } from '../compiled/index.ts'
import type { FieldType } from '../field/base/index.ts'
import { BigIntField } from '../field/bigint/index.ts'
import { BooleanField } from '../field/boolean/index.ts'
import { BytesField } from '../field/bytes/index.ts'
import { NumberField } from '../field/number/index.ts'
import { TextField } from '../field/text/index.ts'
import { Arrive, Move } from '../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../handshake/packets/index.ts'
import { Packet } from '../packet/index.ts'
import type { Role } from '../protocol/index.ts'
import type { SchemaType } from '../schema/index.ts'
import { TextProtocol, type TextFraming } from '../text/protocol/index.ts'
import { TreeShape, type TreeStyle } from '../tree/index.ts'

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
}

/**
 * How a JSON protocol frames and tags its packets
 */
export type JsonOptions = TextFraming & {
  /**
   * Property naming each packet's type, type by default
   */
  readonly key?: string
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
   * Bun's native UTF-8 slice reader
   */
  private static readonly utf8Slice: Utf8Slice = (
    Buffer.prototype as Utf8Source
  ).utf8Slice

  /**
   * Property naming each packet's type
   */
  private readonly key: string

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
   * Reusable scratch buffer for direct encode calls
   */
  private scratch: Uint8Array

  /**
   * @param options framing and tag
   * @param key property naming each packet's type
   */
  private constructor(options: JsonOptions, key: string) {
    super(options, 'line')

    this.key = key
    this.prefixBytes = JsonProtocol.textEncoder.encode(
      `{${JSON.stringify(key)}:"`,
    )
    this.names = new Map<string, Entry>()
    this.types = new Map<unknown, Entry>()
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.lastName = null
    this.lastNamed = null
    this.lastTagBytes = null
    this.lastFastNamed = null
    this.lastType = null
    this.lastTyped = null
    this.scratch = new Uint8Array(512)
  }

  /**
   * A protocol with no packets yet
   * @param options framing and tag
   */
  public static of(options: JsonOptions = {}): JsonProtocol {
    const key = options.key ?? 'type'
    if (key.length === 0 || key === '__proto__') {
      throw new Error('Key is invalid')
    }

    return new JsonProtocol(options, key)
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

    const shape = TreeShape.of<P>(type, JsonProtocol.style, this.shapes)
    const entry: Entry = {
      name,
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
    if (reads) this.names.set(name, entry)
    if (writes) this.types.set(type, entry)

    return this
  }

  /**
   * The bytes a packet takes on a stream, delimiter included, or null
   * @param packet what's being sent
   */
  public override encode(packet: unknown): Uint8Array | null {
    const entry = this.entryForWrite(packet)
    const fast = entry?.fastBytes ?? null
    if (fast !== null) {
      const room = fast.bound(packet as object)
      if (room >= 0) {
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

    return super.encode(packet)
  }

  /**
   * Most bytes a packet takes written straight in, or -1
   * @param packet what's being sent
   */
  public override measure(packet: unknown): number {
    const entry = this.entryForWrite(packet)
    const fast = entry?.fastBytes ?? null
    if (fast !== null) {
      const room = fast.bound(packet as object)
      if (room >= 0) return room
    }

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
    const entry = this.entryForWrite(packet)
    const fast = entry?.fastBytes ?? null
    if (fast !== null) {
      const written = fast.write(packet as object, target, offset)
      if (written < 0) return -1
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

    return entry.shape.readPlain(record, this.key)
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
   * Scratch buffer large enough for a direct encode
   * @param size bytes needed
   */
  private ensureScratch(size: number): Uint8Array {
    if (size <= this.scratch.length) return this.scratch

    this.scratch = new Uint8Array(Math.max(size, this.scratch.length * 2))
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
   * Compiles a canonical JSON byte reader for primitive schemas, or null
   * @param type the packet class
   */
  private static compileByteReader<P>(type: SchemaType<P>): ByteReader | null {
    const schema = type.schema
    if (schema.rules.length > 0) return null

    const entries = schema.entries
    const maker = Packet.maker<P>(type)
    const parameters: string[] = ['type', 'utf8Slice']
    const values: unknown[] = [type, JsonProtocol.utf8Slice]
    if (maker !== null) {
      parameters.push('make')
      values.push(maker)
    }

    const steps: string[] = ['let at = start']
    const fields: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      if (field.rules.length > 0) return null

      const valueName = `v${String(index)}`
      const tag = String(index)
      const delimiter = index === entries.length - 1 ? 0x7d : 0x2c

      if (field instanceof NumberField && field.whole) {
        const keyBytes = JsonProtocol.textEncoder.encode(
          `,${JSON.stringify(entry.name)}:`,
        )
        steps.push(JsonProtocol.emitByteMatch(keyBytes))
        steps.push(
          JsonProtocol.emitReadInteger(field, valueName, tag, delimiter),
        )
      } else if (field instanceof BooleanField) {
        const keyBytes = JsonProtocol.textEncoder.encode(
          `,${JSON.stringify(entry.name)}:`,
        )
        steps.push(JsonProtocol.emitByteMatch(keyBytes))
        steps.push(
          `let ${valueName}`,
          `if (at + 4 <= end && bytes[at] === 116 && bytes[at + 1] === 114 && bytes[at + 2] === 117 && bytes[at + 3] === 101) { ${valueName} = true; at += 4 }`,
          `else if (at + 5 <= end && bytes[at] === 102 && bytes[at + 1] === 97 && bytes[at + 2] === 108 && bytes[at + 3] === 115 && bytes[at + 4] === 101) { ${valueName} = false; at += 5 }`,
          'else return null',
        )
      } else if (field instanceof TextField && field.pattern === null) {
        const keyBytes = JsonProtocol.textEncoder.encode(
          `,${JSON.stringify(entry.name)}:"`,
        )
        steps.push(JsonProtocol.emitByteMatch(keyBytes))
        steps.push(JsonProtocol.emitReadText(field, valueName, tag))
      } else {
        return null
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

    return Compiled.build<ByteReader>(
      parameters,
      values,
      ['return function readBytes(bytes, start, end) {', ...steps, '}'].join(
        '\n',
      ),
    )
  }

  /**
   * Compiles a direct JSON byte sizer and writer for primitive schemas, or null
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
    const parameters: string[] = ['Failure', 'plainText', 'utf8Write']
    const values: unknown[] = [
      EncoderError,
      JsonProtocol.plainText,
      TextProtocol.utf8Write,
    ]
    const boundSteps: string[] = []
    const writeSteps: string[] = ['let at = offset']
    let fixed = 0
    let literal = `{${JSON.stringify(tag)}:${JSON.stringify(name)}`
    let chunkIndex = 0

    const flushLiteral = (text: string): void => {
      const encoded = JsonProtocol.textEncoder.encode(text)
      fixed += encoded.length
      const chunkName = `c${String(chunkIndex++)}`
      if (encoded.length > 24) {
        parameters.push(chunkName)
        values.push(encoded)
      }

      writeSteps.push(...JsonProtocol.emitStaticBytes(encoded, chunkName))
    }

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      if (field.rules.length > 0) return null

      const key = Compiled.key(entry.name)
      const valueName = `v${String(index)}`
      const fieldName = `f${String(index)}`
      const tagName = String(index)
      parameters.push(fieldName)
      values.push(field)
      writeSteps.push(`const ${valueName} = packet[${key}]`)

      if (
        field instanceof NumberField &&
        field.whole &&
        field.min >= 0 &&
        field.kind !== 'varint' &&
        field.kind !== 'varuint'
      ) {
        const min = String(field.min)
        const max = String(field.max)
        const check =
          field.kind === 'uint32'
            ? `typeof ${valueName} !== 'number' || (${valueName} >>> 0) !== ${valueName} || ${valueName} < ${min} || ${valueName} > ${max}`
            : `typeof ${valueName} !== 'number' || (${valueName} | 0) !== ${valueName} || ${valueName} < ${min} || ${valueName} > ${max}`
        writeSteps.push(
          `if (${check}) throw new Failure(${fieldName}.refusal(${valueName}) ?? 'Number is invalid')`,
        )
        literal += `,${JSON.stringify(entry.name)}:`
        flushLiteral(literal)
        literal = ''
        fixed += String(field.max).length
        writeSteps.push(...JsonProtocol.emitWriteUint(valueName, tagName))
      } else if (field instanceof BooleanField) {
        writeSteps.push(
          `if (typeof ${valueName} !== 'boolean') throw new Failure(${fieldName}.refusal(${valueName}) ?? 'Boolean is invalid')`,
        )
        literal += `,${JSON.stringify(entry.name)}:`
        flushLiteral(literal)
        literal = ''
        fixed += 5
        writeSteps.push(
          `if (${valueName}) { target[at] = 116; target[at + 1] = 114; target[at + 2] = 117; target[at + 3] = 101; at += 4 }`,
          `else { target[at] = 102; target[at + 1] = 97; target[at + 2] = 108; target[at + 3] = 115; target[at + 4] = 101; at += 5 }`,
        )
      } else if (field instanceof TextField && field.pattern === null) {
        const checks = [`typeof ${valueName} !== 'string'`]
        if (field.min > 0)
          checks.push(`${valueName}.length < ${String(field.min)}`)
        if (field.max !== null) {
          checks.push(`${valueName}.length > ${String(field.max)}`)
        }

        writeSteps.push(
          `if (${checks.join(' || ')}) throw new Failure(${fieldName}.refusal(${valueName}) ?? 'Text is invalid')`,
          `if (!plainText.test(${valueName})) return -1`,
        )
        boundSteps.push(
          `const ${valueName} = packet[${key}]`,
          `if (typeof ${valueName} !== 'string') return -1`,
          `size += 3 * ${valueName}.length`,
        )
        literal += `,${JSON.stringify(entry.name)}:"`
        flushLiteral(literal)
        literal = '"'
        writeSteps.push(
          `if (${valueName}.length > 0) at += utf8Write.call(target, ${valueName}, at, 3 * ${valueName}.length)`,
        )
      } else {
        return null
      }
    }

    flushLiteral(`${literal}}${delimiter === 0x0a ? '\n' : '\0'}`)
    writeSteps.push('return at - offset')

    const bound = Compiled.build<ByteBound>(
      [],
      [],
      [
        'return function bound(packet) {',
        `let size = ${String(fixed)}`,
        ...boundSteps,
        'return size',
        '}',
      ].join('\n'),
    )
    const write = Compiled.build<ByteWriter>(
      parameters,
      values,
      [
        'return function writeBytes(packet, target, offset) {',
        ...writeSteps,
        '}',
      ].join('\n'),
    )

    return { bound, write }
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
      `else { const s${tag} = String(${value}); for (let i${tag} = 0; i${tag} < s${tag}.length; i${tag}++) target[at++] = s${tag}.charCodeAt(i${tag}) }`,
    ]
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
   * Statements reading an ASCII integer off JSON bytes
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param delimiter byte expected immediately after the number
   */
  private static emitReadInteger(
    field: NumberField,
    value: string,
    tag: string,
    delimiter: number,
  ): string {
    const min = String(field.min)
    const max = String(field.max)
    const maxDigits = Math.min(
      15,
      Math.max(String(field.max).length, String(Math.abs(field.min)).length),
    )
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
      `let ${value} = d${tag}`,
      'at += 1',
      `if (d${tag} === 0) {`,
      field.min < 0
        ? `if (s${tag} || at >= end || bytes[at] !== ${String(delimiter)}) return null`
        : `if (at >= end || bytes[at] !== ${String(delimiter)}) return null`,
      '} else {',
      `let c${tag} = 1`,
      'while (at < end) {',
      `const n${tag} = bytes[at]`,
      `if (n${tag} === ${String(delimiter)}) break`,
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
   * Statements reading an unescaped JSON string off bytes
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
      'while (at < end) {',
      `const b${tag} = bytes[at]`,
      `if (b${tag} === 0x22) break`,
      `if (b${tag} === 0x5c || b${tag} < 0x20) return null`,
      'at += 1',
      '}',
      'if (at >= end) return null',
      `const ${value} = utf8Slice.call(bytes, s${tag}, at)`,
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
