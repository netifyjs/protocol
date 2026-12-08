import { ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'
import { XML } from 'bun'

import { Compiled } from '../../compiled/index.ts'
import type { FieldType } from '../../field/base/index.ts'
import { BigIntField } from '../../field/bigint/index.ts'
import { BooleanField } from '../../field/boolean/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { NumberField } from '../../field/number/index.ts'
import { TextField } from '../../field/text/index.ts'
import { Arrive, Move } from '../../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import { Packet } from '../../packet/index.ts'
import type { Role } from '../../protocol/index.ts'
import type { SchemaType } from '../../schema/index.ts'
import { TextProtocol, type TextFraming } from '../../text/protocol/index.ts'
import { TreeShape, type TreeStyle } from '../../tree/index.ts'
import { XmlShape } from '../shape/index.ts'

/**
 * Bun's native UTF-8 decoder on a byte range
 */
type Utf8Slice = (this: Uint8Array, start: number, end: number) => string

/**
 * Where Bun keeps its native UTF-8 decoder
 */
type Utf8Source = {
  /**
   * Decodes a byte range
   */
  readonly utf8Slice: Utf8Slice
}

/**
 * Reads a packet straight off canonical XML bytes, or null
 */
type ByteReader = (
  bytes: Uint8Array,
  start: number,
  end: number,
) => object | null

/**
 * Turns one packet straight into its XML document
 */
type Formatter = (packet: object) => string

/**
 * Upper bound on bytes a packet's XML frame takes, or -1
 */
type ByteBound = (packet: object) => number

/**
 * Writes a canonical XML packet and delimiter straight into bytes, or -1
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
   * Writes the XML frame straight into bytes, or -1
   */
  readonly write: ByteWriter
}

/**
 * Turns a parsed root element straight into a packet
 */
type Parser = (root: XML.Value) => object

/**
 * Inline check and XML snippet for one field
 */
type FieldSnippet = {
  /**
   * Validation statement
   */
  readonly check: string

  /**
   * XML content expression
   */
  readonly emit: string
}

/**
 * How an XML protocol frames its packets
 */
export type XmlOptions = TextFraming

/**
 * One packet the protocol knows
 */
type Entry = {
  /**
   * Its element name
   */
  readonly name: string

  /**
   * Opening root tag bytes
   */
  readonly openBytes: Uint8Array

  /**
   * Its elements as plain values
   */
  readonly xml: XmlShape

  /**
   * Its schema as plain value steps
   */
  readonly shape: TreeShape<object>

  /**
   * Fast-path canonical byte reader, or null
   */
  readonly fastRead: ByteReader | null

  /**
   * Direct byte bound and writer for plain XML, or null
   */
  readonly fastBytes: FastBytes | null

  /**
   * Direct XML parser, or null
   */
  readonly read: Parser | null

  /**
   * Direct XML formatter, or null
   */
  readonly write: Formatter | null
}

/**
 * XML documents named after their packet, null ended on streams by default
 * @class
 */
export class XmlProtocol extends TextProtocol {
  /**
   * Every leaf as text
   */
  private static readonly style: TreeStyle = {
    text: true,
    bigints: false,
    bytes: false,
  }

  /**
   * Decodes UTF-8 straight from any Uint8Array
   */
  private static readonly utf8Slice: Utf8Slice = (
    Buffer.prototype as unknown as Utf8Source
  ).utf8Slice

  /**
   * Encodes static XML tag bytes once at registration
   */
  private static readonly textEncoder: TextEncoder = new TextEncoder()

  /**
   * Doctypes, which could declare entities
   */
  private static readonly doctype: RegExp = /<!DOCTYPE/i

  /**
   * Plain numbers in JSON's grammar
   */
  private static readonly decimal: RegExp =
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/

  /**
   * Packets by element name
   */
  private readonly names: Map<string, Entry>

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, Entry>

  /**
   * XML steps compiled so far, nested ones included
   */
  private readonly elements: Map<unknown, XmlShape>

  /**
   * Plain value steps compiled so far, nested ones included
   */
  private readonly shapes: Map<unknown, TreeShape<unknown>>

  /**
   * Last element name parsed, or null
   */
  private lastName: string | null

  /**
   * Entry for the last element name parsed, or null
   */
  private lastNamed: Entry | null

  /**
   * Opening tag bytes of the last fast-path packet, or null
   */
  private lastOpenBytes: Uint8Array | null

  /**
   * Entry for the last fast-path packet, or null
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
   * @param options framing
   */
  private constructor(options: XmlOptions) {
    super(options, 'null')

    this.names = new Map<string, Entry>()
    this.types = new Map<unknown, Entry>()
    this.elements = new Map<unknown, XmlShape>()
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.lastName = null
    this.lastNamed = null
    this.lastOpenBytes = null
    this.lastFastNamed = null
    this.lastType = null
    this.lastTyped = null
    this.scratch = new Uint8Array(512)
  }

  /**
   * A protocol with no packets yet
   * @param options framing
   */
  public static of(options: XmlOptions = {}): XmlProtocol {
    return new XmlProtocol(options)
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
   * Adds a packet under its element name
   * @param name its element on the wire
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

    const xml = XmlShape.of(type, this.elements)
    const shape = TreeShape.of<P>(type, XmlProtocol.style, this.shapes)
    const entry: Entry = {
      name,
      openBytes: XmlProtocol.textEncoder.encode(`<${name}>`),
      xml,
      shape,
      fastRead: reads ? XmlProtocol.compileByteReader(name, type) : null,
      fastBytes: writes
        ? XmlProtocol.compileByteWriter(name, this.delimiter, type)
        : null,
      read: reads ? XmlProtocol.compileParser(type) : null,
      write: writes ? XmlProtocol.compileFormatter(name, type) : null,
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
   * Reads a canonical XML packet straight off raw bytes, or null
   * @param bytes backing array
   * @param start first byte of the packet
   * @param end index just past the packet
   */
  protected override parseBytes(
    bytes: Uint8Array,
    start: number,
    end: number,
  ): object | null {
    if (start >= end || bytes[start] !== 0x3c) return null

    const lastOpen = this.lastOpenBytes
    let at: number
    let entry: Entry | null
    if (
      lastOpen !== null &&
      start + lastOpen.length < end &&
      XmlProtocol.matches(bytes, start, lastOpen)
    ) {
      entry = this.lastFastNamed
      at = start + lastOpen.length
    } else {
      let close = start + 1
      while (close < end) {
        const byte = bytes[close] ?? 0
        if (byte === 0x3e) break
        if (
          byte <= 0x20 ||
          byte === 0x2f ||
          byte === 0x3c ||
          byte === 0x21 ||
          byte === 0x3f
        ) {
          return null
        }

        close += 1
      }

      if (close >= end || close === start + 1) return null

      const name = XmlProtocol.utf8Slice.call(bytes, start + 1, close)
      entry = this.names.get(name) ?? null
      if (entry !== null) {
        this.lastOpenBytes = entry.openBytes
        this.lastFastNamed = entry
      }

      at = close + 1
    }

    const fast = entry?.fastRead ?? null
    if (fast === null) return null

    return fast(bytes, at, end)
  }

  /**
   * Reads one packet's document
   * @param text the packet without its delimiter
   */
  protected parse(text: string): object {
    if (text.includes('<!') && XmlProtocol.doctype.test(text)) {
      throw new DecoderError('Doctype is not allowed')
    }

    let document: XML.Document
    try {
      document = XML.parse(text)
    } catch (cause) {
      throw new DecoderError('XML is invalid', { cause })
    }

    for (const name in document) {
      let entry: Entry | null
      if (name === this.lastName) {
        entry = this.lastNamed
      } else {
        entry = this.names.get(name) ?? null
        this.lastName = name
        this.lastNamed = entry
      }

      const root = document[name]
      if (entry === null || root === undefined) break
      if (entry.read !== null) return entry.read(root)

      return entry.shape.readPlain(entry.xml.read(root))
    }

    throw new DecoderError('Packet is unknown')
  }

  /**
   * One packet's document, or null for anything else
   * @param packet what's being sent
   */
  protected format(packet: unknown): string | null {
    const entry = this.entryForWrite(packet)
    if (entry === null) return null
    if (entry.write !== null) return entry.write(packet as object)

    const values: Record<string, unknown> = {}
    entry.shape.write(packet as object, values)

    return XmlShape.write(entry.name, values)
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
   * Compiles a direct XML formatter for schemas of primitive fields, or null
   * @param name root element name
   * @param type the packet class
   */
  private static compileFormatter<P>(
    name: string,
    type: SchemaType<P>,
  ): Formatter | null {
    const schema = type.schema
    const entries = schema.entries
    const parameters: string[] = ['schema', 'Failure', 'Xml', 'plain']
    const values: unknown[] = [schema, EncoderError, XmlShape, XmlShape.plain]
    const checks: string[] =
      schema.rules.length > 0
        ? [
            'const reason = schema.breach(packet)',
            'if (reason !== null) throw new Failure(reason)',
          ]
        : []
    const parts: string[] = []
    let literal = `<${name}>`

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      const fieldName = `f${String(index)}`
      const snippet = XmlProtocol.inlineFormat(
        entry.field,
        valueName,
        fieldName,
      )
      if (snippet === null) return null

      parameters.push(fieldName)
      values.push(entry.field)
      checks.push(`const ${valueName} = packet[${Compiled.key(entry.name)}]`)
      checks.push(snippet.check)
      literal += `<${entry.name}>`
      parts.push(JSON.stringify(literal))
      parts.push(snippet.emit)
      literal = `</${entry.name}>`
    }

    parts.push(JSON.stringify(`${literal}</${name}>`))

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
   * Compiles a fast-path canonical XML byte reader for primitive schemas, or null
   * @param name root element name
   * @param type the packet class
   */
  private static compileByteReader<P>(
    name: string,
    type: SchemaType<P>,
  ): ByteReader | null {
    const schema = type.schema
    if (schema.rules.length > 0) return null

    const entries = schema.entries
    const maker = Packet.maker<P>(type)
    const parameters: string[] = ['type', 'utf8Slice']
    const values: unknown[] = [type, XmlProtocol.utf8Slice]
    if (maker !== null) {
      parameters.push('make')
      values.push(maker)
    }

    const steps: string[] = ['let at = start']
    const fields: string[] = []
    const args: string[] = []
    let pending = ''

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      if (field.rules.length > 0) return null

      const valueName = `v${String(index)}`
      const tag = String(index)
      const open = XmlProtocol.textEncoder.encode(`${pending}<${entry.name}>`)
      steps.push(XmlProtocol.emitByteMatch(open))

      if (field instanceof NumberField && field.whole && field.min >= 0) {
        if (field.kind === 'varint' || field.kind === 'varuint') return null

        steps.push(XmlProtocol.emitReadUint(field, valueName, tag))
      } else if (field instanceof BooleanField) {
        steps.push(
          `let ${valueName}`,
          `if (at < end && bytes[at] === 49) { ${valueName} = true; at += 1 }`,
          `else if (at < end && bytes[at] === 48) { ${valueName} = false; at += 1 }`,
          `else if (at + 4 <= end && bytes[at] === 116 && bytes[at + 1] === 114 && bytes[at + 2] === 117 && bytes[at + 3] === 101) { ${valueName} = true; at += 4 }`,
          `else if (at + 5 <= end && bytes[at] === 102 && bytes[at + 1] === 97 && bytes[at + 2] === 108 && bytes[at + 3] === 115 && bytes[at + 4] === 101) { ${valueName} = false; at += 5 }`,
          'else return null',
        )
      } else if (field instanceof TextField && field.pattern === null) {
        steps.push(XmlProtocol.emitReadText(field, valueName, tag))
      } else {
        return null
      }

      pending = `</${entry.name}>`
      fields.push(`${Compiled.key(entry.name)}: ${valueName}`)
      args.push(valueName)
    }

    const closing = XmlProtocol.textEncoder.encode(`${pending}</${name}>`)
    steps.push(XmlProtocol.emitByteMatch(closing))
    steps.push('if (at !== end) return null')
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
   * Compiles a direct XML byte sizer and writer for primitive schemas, or null
   * @param name root element name
   * @param delimiter trailing frame byte
   * @param type the packet class
   */
  private static compileByteWriter<P>(
    name: string,
    delimiter: number,
    type: SchemaType<P>,
  ): FastBytes | null {
    const schema = type.schema
    if (schema.rules.length > 0) return null

    const entries = schema.entries
    const parameters: string[] = ['Failure', 'plain', 'utf8Write']
    const values: unknown[] = [
      EncoderError,
      XmlShape.plain,
      TextProtocol.utf8Write,
    ]
    const boundSteps: string[] = []
    const writeSteps: string[] = ['let at = offset']
    let fixed = 0
    let literal = `<${name}>`
    let chunkIndex = 0

    const flushLiteral = (text: string): void => {
      const encoded = XmlProtocol.textEncoder.encode(text)
      fixed += encoded.length
      const chunkName = `c${String(chunkIndex++)}`
      if (encoded.length > 24) {
        parameters.push(chunkName)
        values.push(encoded)
      }

      writeSteps.push(...XmlProtocol.emitStaticBytes(encoded, chunkName))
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
        literal += `<${entry.name}>`
        flushLiteral(literal)
        literal = `</${entry.name}>`
        fixed += String(field.max).length
        writeSteps.push(...XmlProtocol.emitWriteUint(valueName, tagName))
      } else if (field instanceof BooleanField) {
        writeSteps.push(
          `if (typeof ${valueName} !== 'boolean') throw new Failure(${fieldName}.refusal(${valueName}) ?? 'Boolean is invalid')`,
        )
        literal += `<${entry.name}>`
        flushLiteral(literal)
        literal = `</${entry.name}>`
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
          `if (!plain.test(${valueName})) return -1`,
        )
        boundSteps.push(
          `const ${valueName} = packet[${key}]`,
          `if (typeof ${valueName} !== 'string') return -1`,
          `size += 3 * ${valueName}.length`,
        )
        literal += `<${entry.name}>`
        flushLiteral(literal)
        literal = `</${entry.name}>`
        writeSteps.push(
          `if (${valueName}.length > 0) at += utf8Write.call(target, ${valueName}, at, 3 * ${valueName}.length)`,
        )
      } else {
        return null
      }
    }

    flushLiteral(`${literal}</${name}>${delimiter === 0x0a ? '\n' : '\0'}`)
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
   * Statements checking the next bytes match a constant tag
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
   * Statements reading an ASCII non-negative integer off XML bytes
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitReadUint(
    field: NumberField,
    value: string,
    tag: string,
  ): string {
    const min = String(field.min)
    const max = String(field.max)
    return [
      'if (at >= end) return null',
      `const d${tag} = bytes[at] - 48`,
      `if (d${tag} < 0 || d${tag} > 9) return null`,
      `let ${value} = d${tag}`,
      'at += 1',
      `if (d${tag} === 0) {`,
      `if (at >= end || bytes[at] !== 0x3c) return null`,
      '} else {',
      `let c${tag} = 1`,
      'while (at < end) {',
      `const n${tag} = bytes[at]`,
      `if (n${tag} === 0x3c) break`,
      `const g${tag} = n${tag} - 48`,
      `if (g${tag} < 0 || g${tag} > 9) return null`,
      `if (++c${tag} > 10) return null`,
      `${value} = ${value} * 10 + g${tag}`,
      'at += 1',
      '}',
      '}',
      `if (${value} < ${min} || ${value} > ${max}) return null`,
    ].join('\n')
  }

  /**
   * Statements reading unescaped XML element text off bytes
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
      `if (b${tag} === 0x3c) break`,
      `if (b${tag} === 0x26 || b${tag} === 0x3e || b${tag} < 0x20 || b${tag} === 0xef) return null`,
      'at += 1',
      '}',
      'if (at >= end) return null',
      `const ${value} = utf8Slice.call(bytes, s${tag}, at)`,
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
   * Compiles a fused XML element parser for schemas of primitive fields, or null
   * @param type the packet class
   */
  private static compileParser<P>(type: SchemaType<P>): Parser | null {
    const schema = type.schema
    const entries = schema.entries
    const parameters: string[] = ['type', 'schema', 'Failure', 'Xml', 'decimal']
    const values: unknown[] = [
      type,
      schema,
      DecoderError,
      XmlShape,
      XmlProtocol.decimal,
    ]
    const steps: string[] = []
    const fields: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const key = Compiled.key(entry.name)
      const rawName = `a${String(index)}`
      const valueName = `v${String(index)}`
      const fieldName = `f${String(index)}`
      const parse = XmlProtocol.inlineParse(
        entry.field,
        rawName,
        valueName,
        fieldName,
      )
      if (parse === null) return null

      parameters.push(fieldName)
      values.push(entry.field)

      const take =
        entry.name in Object.prototype
          ? `Object.hasOwn(root, ${key}) ? root[${key}] : undefined`
          : `root[${key}]`
      steps.push(
        `const ${rawName} = ${take}`,
        `if (${rawName} === undefined) Xml.rejectMissing(root)`,
        `if (typeof ${rawName} !== 'string') {`,
        `if (Array.isArray(${rawName})) throw new Failure('Field is repeated')`,
        `Xml.text(${rawName})`,
        '}',
        parse,
      )
      fields.push(`${key}: ${valueName}`)
    }

    const emptyBranch =
      entries.length === 0
        ? [
            "if (root.trim().length > 0) throw new Failure('Text is unexpected')",
            'const packet = type.from({})',
            ...(schema.rules.length > 0
              ? [
                  'const reason = schema.breach(packet)',
                  'if (reason !== null) throw new Failure(reason)',
                ]
              : []),
            'return packet',
          ]
        : [
            "if (root.trim().length > 0) throw new Failure('Text is unexpected')",
            "throw new Failure('Field is missing')",
          ]

    return Compiled.build<Parser>(
      parameters,
      values,
      [
        'return function parse(root) {',
        "if (typeof root === 'string') {",
        ...emptyBranch,
        '}',
        ...steps,
        `if (Object.keys(root).length !== ${String(entries.length)}) Xml.rejectExtra(root)`,
        `const packet = type.from({ ${fields.join(', ')} })`,
        ...(schema.rules.length > 0
          ? [
              'const reason = schema.breach(packet)',
              'if (reason !== null) throw new Failure(reason)',
            ]
          : []),
        'return packet',
        '}',
      ].join('\n'),
    )
  }

  /**
   * Inline check and XML content snippet for one primitive field, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param owner bound variable holding the field
   */
  private static inlineFormat(
    field: FieldType<unknown>,
    value: string,
    owner: string,
  ): FieldSnippet | null {
    if (field.rules.length > 0) return null
    if (field instanceof NumberField) {
      const test = XmlProtocol.numberCheck(field, value)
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
        emit: value,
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
        emit: `(plain.test(${value}) ? ${value} : Xml.escape(${value}))`,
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
        emit: `${value}.toBase64()`,
      }
    }

    return null
  }

  /**
   * Inline parse statements for one primitive field, or null
   * @param field what it holds
   * @param raw local variable holding the element text
   * @param value local variable to receive the parsed value
   * @param owner bound variable holding the field
   */
  private static inlineParse(
    field: FieldType<unknown>,
    raw: string,
    value: string,
    owner: string,
  ): string | null {
    if (field.rules.length > 0) return null
    if (field instanceof TextField && field.pattern === null) {
      const checks: string[] = []
      if (field.min > 0) checks.push(`${raw}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${raw}.length > ${String(field.max)}`)
      }

      const guard =
        checks.length === 0
          ? ''
          : `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${raw}) ?? 'Text is invalid')\n`
      return `${guard}const ${value} = ${raw}`
    }

    if (field instanceof NumberField) {
      if (field.whole && field.min >= 0) {
        return [
          `let ${value} = Xml.unsigned(${raw})`,
          `if (Number.isNaN(${value})) {`,
          `if (!decimal.test(${raw})) throw new Failure(${owner}.refusal(${raw}) ?? 'Number is invalid')`,
          `${value} = Number(${raw})`,
          '}',
          `if (${XmlProtocol.numberCheck(field, value)}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
        ].join('\n')
      }

      return [
        `if (!decimal.test(${raw})) throw new Failure(${owner}.refusal(${raw}) ?? 'Number is invalid')`,
        `const ${value} = Number(${raw})`,
        `if (${XmlProtocol.numberCheck(field, value)}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')`,
      ].join('\n')
    }

    if (field instanceof BooleanField) {
      return [
        `let ${value}`,
        `if (${raw} === 'true' || ${raw} === '1') ${value} = true`,
        `else if (${raw} === 'false' || ${raw} === '0') ${value} = false`,
        `else throw new Failure(${owner}.refusal(${raw}) ?? 'Boolean is invalid')`,
      ].join('\n')
    }

    return null
  }

  /**
   * Condition that fails if a number does not fit a number field
   * @param field the number field
   * @param value local variable holding the number
   */
  private static numberCheck(field: NumberField, value: string): string {
    const min = String(field.min)
    const max = String(field.max)
    if (!field.whole) {
      return `typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}`
    }

    if (field.kind === 'uint32') {
      return `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
    }

    if (field.kind === 'varint' || field.kind === 'varuint') {
      return `typeof ${value} !== 'number' || !Number.isInteger(${value}) || ${value} < ${min} || ${value} > ${max}`
    }

    return `typeof ${value} !== 'number' || (${value} | 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
  }

  /**
   * Why a packet can't go under a name, or null
   * @param name its element on the wire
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
    if (!XmlShape.valid(name)) return 'Name is invalid'
    if (reads && this.names.has(name)) return 'Name is taken'
    if (writes && this.types.has(type)) return 'Packet is already added'

    return null
  }
}
