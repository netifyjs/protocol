import { ByteBuf, DecoderError, EncoderError } from '@netifyjs/netify'
import { XML } from 'bun'

import { Compiled } from '../../compiled/index.ts'
import {
  SchemaDescriber,
  type ProtocolDescription,
  type RegisteredPacket,
} from '../../describe/index.ts'
import type { FieldType } from '../../field/base/index.ts'
import { BigIntField } from '../../field/bigint/index.ts'
import { BooleanField } from '../../field/boolean/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { ChoiceField } from '../../field/choice/index.ts'
import { DateField } from '../../field/date/index.ts'
import { FlagsField } from '../../field/flags/index.ts'
import { ListField } from '../../field/list/index.ts'
import { MapField } from '../../field/map/index.ts'
import { NestedField } from '../../field/nested/index.ts'
import { NumberField } from '../../field/number/index.ts'
import { OptionalField } from '../../field/optional/index.ts'
import { QuantizedField } from '../../field/quantized/index.ts'
import { SetField } from '../../field/set/index.ts'
import { TextField } from '../../field/text/index.ts'
import { TupleField } from '../../field/tuple/index.ts'
import { UuidField } from '../../field/uuid/index.ts'
import { Arrive, Move } from '../../handoff/packets/index.ts'
import { Hello, Refused, Welcome } from '../../handshake/packets/index.ts'
import type { InvalidOptions } from '../../invalid/index.ts'
import { Packet } from '../../packet/index.ts'
import type { Role } from '../../protocol/index.ts'
import { RpcReply, RpcRequest } from '../../rpc/packets/index.ts'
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

  /**
   * Decodes an ASCII or Latin-1 byte range directly
   */
  readonly latin1Slice: Utf8Slice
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
 * Shared state while compiling an XML byte reader
 */
type XmlReadContext = {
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
 * Shared state while compiling an XML byte writer
 */
type XmlWriteContext = {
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
   * Its packet class
   */
  readonly type: SchemaType<object>

  /**
   * Per-packet invalid handling override, or null
   */
  readonly invalid: InvalidOptions | null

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
   * Direct byte reader for canonical XML, or null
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
   * Decodes 7-bit ASCII straight from any Uint8Array
   */
  private static readonly latin1Slice: Utf8Slice = (
    Buffer.prototype as unknown as Utf8Source
  ).latin1Slice

  /**
   * Encodes static XML tag bytes once at registration
   */
  private static readonly textEncoder: TextEncoder = new TextEncoder()

  /**
   * Largest reusable scratch buffer kept on the protocol
   */
  private static readonly maxScratch: number = 64 * 1024

  /**
   * Deepest XML element nesting allowed before parsing
   */
  private static readonly deepest: number = 256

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
   * Outbound packet classes by element name
   */
  private readonly writeNames: Map<string, unknown>

  /**
   * Packets by class
   */
  private readonly types: Map<unknown, Entry>

  /**
   * Registered packet metadata in registration order
   */
  private readonly registered: RegisteredPacket[]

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
   * Opening tag bytes of the last packet read off raw bytes, or null
   */
  private lastOpenBytes: Uint8Array | null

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
   * @param options framing
   */
  private constructor(options: XmlOptions) {
    super(options, 'null')

    this.names = new Map<string, Entry>()
    this.writeNames = new Map<string, unknown>()
    this.types = new Map<unknown, Entry>()
    this.registered = []
    this.elements = new Map<unknown, XmlShape>()
    this.shapes = new Map<unknown, TreeShape<unknown>>()
    this.lastName = null
    this.lastNamed = null
    this.lastOpenBytes = null
    this.lastFastNamed = null
    this.lastType = null
    this.lastTyped = null
    this.measuredEntry = null
    this.scratch = new Uint8Array(512)
    this.bypassFor = null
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
   * Adds the RPC envelope packets under names of their own
   */
  protected override reserveRpc(): void {
    this.add<RpcRequest>('_req', RpcRequest).add<RpcReply>('_res', RpcReply)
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
      type,
      invalid: type.schema.invalid,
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
    if (reads) {
      this.names.set(name, entry)
      this.noteInvalidOverride(entry.invalid)
      if (entry.fastRead !== null) this.hasFastRead = true
    }

    if (writes) {
      this.types.set(type, entry)
      this.writeNames.set(name, type)
    }
    this.registered.push({ id: name, type, sender })

    return this
  }

  /**
   * Structured introspection summary of this protocol and its packets
   */
  public override describe(): ProtocolDescription {
    return SchemaDescriber.describeProtocol(
      'xml',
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
   * A packet's XML bytes without its delimiter, or null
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
   * Packet class read from the XML root element name without parsing fields, or null
   * @param bytes encoded wire frame
   */
  public override packetType(bytes: Uint8Array): unknown {
    let start = 0
    const end = bytes.length
    while (start < end) {
      const byte = bytes[start] ?? 0
      if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) {
        start += 1
        continue
      }

      break
    }

    if (start >= end || bytes[start] !== 0x3c) return null

    const from = start + 1
    let close = from
    while (close < end) {
      const byte = bytes[close] ?? 0
      if (byte === 0x3e || byte === 0x2f || byte <= 0x20) break
      if (byte === 0x3c || byte === 0x21 || byte === 0x3f) return null

      close += 1
    }

    if (close >= end || close === from) return null

    const name = XmlProtocol.utf8Slice.call(bytes, from, close)
    return this.writeNames.get(name) ?? this.names.get(name)?.type ?? null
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

    XmlProtocol.checkDepth(text)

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

      if (entry.invalid !== null) {
        try {
          if (entry.read !== null) return entry.read(root)

          return entry.shape.readPlain(entry.xml.read(root))
        } catch (error) {
          this.markFailurePolicy(entry.invalid)
          throw error
        }
      }

      if (entry.read !== null) return entry.read(root)

      return entry.shape.readPlain(entry.xml.read(root))
    }

    throw new DecoderError('Packet is unknown')
  }

  /**
   * Resolves a packet's invalid-packet override from raw XML bytes, or null
   * @param raw offending frame bytes
   */
  protected override packetInvalid(raw: Uint8Array): InvalidOptions | null {
    const text = XmlProtocol.utf8Slice.call(raw, 0, raw.length)
    const match = /^\s*<([A-Za-z_][\w.-]*)(?:[\s/>]|$)/.exec(text)
    const name = match?.[1]
    if (name === undefined) return null

    return this.names.get(name)?.invalid ?? null
  }

  /**
   * Rejects XML text nested past the element depth limit before parsing
   * @param text raw XML document
   */
  private static checkDepth(text: string): void {
    const length = text.length
    let depth = 0
    let index = 0

    while (index < length) {
      const open = text.indexOf('<', index)
      if (open < 0) return

      const next = open + 1
      if (next >= length) return

      const code = text.charCodeAt(next)
      if (code === 0x21) {
        if (text.startsWith('<!--', open)) {
          const end = text.indexOf('-->', open + 4)
          if (end < 0) return
          index = end + 3
          continue
        }

        if (text.startsWith('<![CDATA[', open)) {
          const end = text.indexOf(']]>', open + 9)
          if (end < 0) return
          index = end + 3
          continue
        }

        const end = text.indexOf('>', next)
        if (end < 0) return
        index = end + 1
        continue
      }

      if (code === 0x3f) {
        const end = text.indexOf('?>', open + 2)
        if (end < 0) return
        index = end + 2
        continue
      }

      if (code === 0x2f) {
        if (depth > 0) depth -= 1

        const end = text.indexOf('>', next + 1)
        if (end < 0) return
        index = end + 1
        continue
      }

      let cursor = next
      let quote = 0
      while (cursor < length) {
        const current = text.charCodeAt(cursor)
        if (quote !== 0) {
          if (current === quote) quote = 0
        } else if (current === 0x22 || current === 0x27) {
          quote = current
        } else if (current === 0x3e) {
          break
        }

        cursor += 1
      }

      if (cursor >= length) return

      if (text.charCodeAt(cursor - 1) === 0x2f) {
        if (depth >= XmlProtocol.deepest) {
          throw new DecoderError('Packet is too deep')
        }
      } else {
        depth += 1
        if (depth > XmlProtocol.deepest) {
          throw new DecoderError('Packet is too deep')
        }
      }

      index = cursor + 1
    }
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
   * Scratch buffer large enough for a direct encode, capped for retention
   * @param size bytes needed
   */
  private ensureScratch(size: number): Uint8Array {
    if (size <= this.scratch.length) return this.scratch
    if (size > XmlProtocol.maxScratch) return new Uint8Array(size)

    this.scratch = new Uint8Array(
      Math.min(XmlProtocol.maxScratch, Math.max(size, this.scratch.length * 2)),
    )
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
   * Compiles a canonical XML byte reader for supported schemas, or null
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
    const parameters: string[] = ['type', 'utf8Slice', 'latin1Slice']
    const values: unknown[] = [
      type,
      XmlProtocol.utf8Slice,
      XmlProtocol.latin1Slice,
    ]
    if (maker !== null) {
      parameters.push('make')
      values.push(maker)
    }

    const context: XmlReadContext = {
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
      const openBytes = XmlProtocol.textEncoder.encode(`<${entry.name}>`)
      const closeBytes = XmlProtocol.textEncoder.encode(`</${entry.name}>`)
      if (field instanceof OptionalField) {
        const innerStep = XmlProtocol.emitReadValue(
          field.inner,
          valueName,
          `${tag}_o`,
          context,
        )
        if (innerStep === null) return null

        steps.push(
          `let ${valueName} = null`,
          `if (${XmlProtocol.emitByteCondition(openBytes)}) {`,
          `at += ${String(openBytes.length)}`,
          innerStep,
          XmlProtocol.emitByteMatch(closeBytes),
          '}',
        )
      } else {
        const valueStep = XmlProtocol.emitReadValue(
          field,
          valueName,
          tag,
          context,
        )
        if (valueStep === null) return null

        steps.push(
          XmlProtocol.emitByteMatch(openBytes),
          `let ${valueName}`,
          valueStep,
          XmlProtocol.emitByteMatch(closeBytes),
        )
      }

      fields.push(`${Compiled.key(entry.name)}: ${valueName}`)
      args.push(valueName)
    }

    const closing = XmlProtocol.textEncoder.encode(`</${name}>`)
    steps.push(XmlProtocol.emitByteMatch(closing))
    steps.push('if (at !== end) return null')
    steps.push(
      maker === null
        ? `return type.from({ ${fields.join(', ')} })`
        : `return new make(${args.join(', ')})`,
    )

    const preamble = ['let at = start', 'let depth = 2', ...context.helpers]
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
   * Statements reading one XML element's inner content into an existing variable, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  private static emitReadValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: XmlReadContext,
  ): string | null {
    if (field.rules.length > 0) return null

    if (field instanceof NumberField) {
      return field.whole
        ? XmlProtocol.emitReadInteger(field, value, tag)
        : XmlProtocol.emitReadFloat(field, value, tag)
    }

    if (field instanceof QuantizedField) {
      const quantParam = `qf_${tag}`
      context.parameters.push(quantParam)
      context.values.push(field)
      return [
        XmlProtocol.emitReadAnyFloat(value, tag),
        `${value} = ${quantParam}.quantize(${value})`,
      ].join('\n')
    }

    if (field instanceof BooleanField) {
      return [
        `if (at < end && bytes[at] === 49) { ${value} = true; at += 1 }`,
        `else if (at < end && bytes[at] === 48) { ${value} = false; at += 1 }`,
        `else if (at + 4 <= end && bytes[at] === 116 && bytes[at + 1] === 114 && bytes[at + 2] === 117 && bytes[at + 3] === 101) { ${value} = true; at += 4 }`,
        `else if (at + 5 <= end && bytes[at] === 102 && bytes[at + 1] === 97 && bytes[at + 2] === 108 && bytes[at + 3] === 115 && bytes[at + 4] === 101) { ${value} = false; at += 5 }`,
        'else return null',
      ].join('\n')
    }

    if (field instanceof TextField) {
      if (!field.hasContentCheck) {
        return XmlProtocol.emitReadText(field, value, tag)
      }

      const textParam = `tf_${tag}`
      context.parameters.push(textParam)
      context.values.push(field)
      return [
        XmlProtocol.emitReadText(field, value, tag),
        `if (${textParam}.checkContent(${value}) !== null) return null`,
      ].join('\n')
    }

    if (field instanceof UuidField) {
      const uuidParam = `uf_${tag}`
      context.parameters.push(uuidParam)
      context.values.push(UuidField)
      return [
        'if (at + 36 >= end || bytes[at + 36] !== 0x3c) return null',
        `${value} = latin1Slice.call(bytes, at, at + 36)`,
        `if (!${uuidParam}.isValid(${value})) return null`,
        `${value} = ${uuidParam}.normalise(${value})`,
        'at += 36',
      ].join('\n')
    }

    if (FlagsField.is(field)) {
      const flagsParam = `fl_${tag}`
      context.parameters.push(flagsParam)
      context.values.push(field)
      const steps: string[] = [
        `if (depth >= ${String(XmlProtocol.deepest)}) return null`,
        `let fm_${tag} = 0`,
      ]
      for (let index = 0; index < field.names.length; index++) {
        const name = field.names[index]
        if (name === undefined) return null

        const openBytes = XmlProtocol.textEncoder.encode(`<${name}>`)
        const closeBytes = XmlProtocol.textEncoder.encode(`</${name}>`)
        const bit = String((1 << index) >>> 0)
        steps.push(
          XmlProtocol.emitByteMatch(openBytes),
          `if (at < end && bytes[at] === 49) { fm_${tag} = (fm_${tag} | ${bit}) >>> 0; at += 1 }`,
          'else if (at < end && bytes[at] === 48) { at += 1 }',
          `else if (at + 4 <= end && bytes[at] === 116 && bytes[at + 1] === 114 && bytes[at + 2] === 117 && bytes[at + 3] === 101) { fm_${tag} = (fm_${tag} | ${bit}) >>> 0; at += 4 }`,
          'else if (at + 5 <= end && bytes[at] === 102 && bytes[at + 1] === 97 && bytes[at + 2] === 108 && bytes[at + 3] === 115 && bytes[at + 4] === 101) { at += 5 }',
          'else return null',
          XmlProtocol.emitByteMatch(closeBytes),
        )
      }

      steps.push(`${value} = ${flagsParam}.unpack(fm_${tag})`)
      return steps.join('\n')
    }

    if (field instanceof DateField) {
      const dateParam = `df_${tag}`
      context.parameters.push(dateParam)
      context.values.push(DateField)
      return [
        `const ds_${tag} = at`,
        'while (at < end) {',
        `const db_${tag} = bytes[at]`,
        `if (db_${tag} === 0x3c) break`,
        `if (db_${tag} < 0x20 || db_${tag} > 0x7f) return null`,
        'at += 1',
        '}',
        'if (at >= end) return null',
        `const dl_${tag} = at - ds_${tag}`,
        `if (dl_${tag} < 20 || dl_${tag} > 27) return null`,
        `${value} = ${dateParam}.parseIso(latin1Slice.call(bytes, ds_${tag}, at))`,
        `if (${value} === null) return null`,
        `const dm_${tag} = ${value}.getTime()`,
        `if (dm_${tag} < ${String(field.minMs)} || dm_${tag} > ${String(field.maxMs)}) return null`,
      ].join('\n')
    }

    if (ChoiceField.is(field)) {
      const choiceParam = `ch_${tag}`
      context.parameters.push(choiceParam)
      context.values.push(field)
      return [
        `const cs_${tag} = at`,
        `let chh_${tag} = 0`,
        'while (at < end) {',
        `const cb_${tag} = bytes[at]`,
        `if (cb_${tag} === 0x3c) break`,
        `if (cb_${tag} === 0x26 || cb_${tag} === 0x3e || cb_${tag} < 0x20 || cb_${tag} === 0xef) return null`,
        `chh_${tag} |= cb_${tag}`,
        'at += 1',
        '}',
        'if (at >= end) return null',
        `${value} = (chh_${tag} & 0x80) === 0 ? latin1Slice.call(bytes, cs_${tag}, at) : utf8Slice.call(bytes, cs_${tag}, at)`,
        `if (${choiceParam}.indexOf(${value}) < 0) return null`,
      ].join('\n')
    }

    if (field instanceof ListField) {
      if (field.item instanceof OptionalField) return null

      const itemVar = `li_${tag}`
      const itemStep = XmlProtocol.emitReadValue(
        field.item,
        itemVar,
        `${tag}_l`,
        context,
      )
      if (itemStep === null) return null

      const itemOpen = XmlProtocol.textEncoder.encode('<item>')
      const itemClose = XmlProtocol.textEncoder.encode('</item>')
      const maxLine =
        field.max === null
          ? ''
          : `if (${value}.length >= ${String(field.max)}) return null`
      const minLine =
        field.min === 0
          ? ''
          : `if (${value}.length < ${String(field.min)}) return null`
      return [
        `${value} = []`,
        'depth += 1',
        `while (${XmlProtocol.emitByteCondition(itemOpen)}) {`,
        `if (depth > ${String(XmlProtocol.deepest)}) return null`,
        maxLine,
        `at += ${String(itemOpen.length)}`,
        `let ${itemVar}`,
        itemStep,
        XmlProtocol.emitByteMatch(itemClose),
        `${value}.push(${itemVar})`,
        '}',
        'depth -= 1',
        minLine,
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    }

    if (field instanceof SetField) {
      if (field.item instanceof OptionalField) return null

      const itemVar = `si_${tag}`
      const itemStep = XmlProtocol.emitReadValue(
        field.item,
        itemVar,
        `${tag}_s`,
        context,
      )
      if (itemStep === null) return null

      const itemOpen = XmlProtocol.textEncoder.encode('<item>')
      const itemClose = XmlProtocol.textEncoder.encode('</item>')
      const maxLine =
        field.max === null
          ? ''
          : `if (${value}.size >= ${String(field.max)}) return null`
      const minLine =
        field.min === 0
          ? ''
          : `if (${value}.size < ${String(field.min)}) return null`
      return [
        `${value} = new Set()`,
        'depth += 1',
        `while (${XmlProtocol.emitByteCondition(itemOpen)}) {`,
        `if (depth > ${String(XmlProtocol.deepest)}) return null`,
        maxLine,
        `at += ${String(itemOpen.length)}`,
        `let ${itemVar}`,
        itemStep,
        XmlProtocol.emitByteMatch(itemClose),
        `if (${value}.has(${itemVar})) return null`,
        `${value}.add(${itemVar})`,
        '}',
        'depth -= 1',
        minLine,
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    }

    if (field instanceof BigIntField) {
      const minParam = `bmin_${tag}`
      const maxParam = `bmax_${tag}`
      context.parameters.push(minParam, maxParam)
      context.values.push(field.min, field.max)
      return [
        `const bs_${tag} = at`,
        'if (at < end && bytes[at] === 0x2d) at += 1',
        'if (at >= end) return null',
        'if (bytes[at] === 48) { at += 1 }',
        'else if (bytes[at] >= 49 && bytes[at] <= 57) { at += 1; while (at < end && bytes[at] >= 48 && bytes[at] <= 57) at += 1 }',
        'else return null',
        'if (at >= end || bytes[at] !== 0x3c) return null',
        `if (at - bs_${tag} > 21) return null`,
        `${value} = BigInt(latin1Slice.call(bytes, bs_${tag}, at))`,
        `if (${value} < ${minParam} || ${value} > ${maxParam}) return null`,
      ].join('\n')
    }

    if (field instanceof BytesField) {
      const longest =
        field.max === null
          ? Number.MAX_SAFE_INTEGER
          : 4 * Math.ceil(field.max / 3)
      const minCheck =
        field.min === 0
          ? ''
          : `if (${value}.length < ${String(field.min)}) return null`
      const maxCheck =
        field.max === null
          ? ''
          : `if (${value}.length > ${String(field.max)}) return null`
      return [
        `const ys_${tag} = at`,
        'while (at < end) {',
        `const yb_${tag} = bytes[at]`,
        `if (yb_${tag} === 0x3c) break`,
        `if (yb_${tag} < 0x20 || yb_${tag} > 0x7f) return null`,
        'at += 1',
        '}',
        'if (at >= end) return null',
        `if (at - ys_${tag} > ${String(longest)}) return null`,
        `try { ${value} = Uint8Array.fromBase64(latin1Slice.call(bytes, ys_${tag}, at)) } catch { return null }`,
        minCheck,
        maxCheck,
      ]
        .filter((line: string): boolean => line.length > 0)
        .join('\n')
    }

    if (TupleField.is(field)) {
      const itemOpen = XmlProtocol.textEncoder.encode('<item>')
      const itemClose = XmlProtocol.textEncoder.encode('</item>')
      const steps: string[] =
        field.items.length > 0
          ? [
              `if (depth >= ${String(XmlProtocol.deepest)}) return null`,
              'depth += 1',
            ]
          : []
      const vars: string[] = []
      for (let index = 0; index < field.items.length; index++) {
        const itemField = field.items[index]
        if (itemField === undefined || itemField instanceof OptionalField) {
          return null
        }

        const itemVar = `ti_${tag}_${String(index)}`
        const itemStep = XmlProtocol.emitReadValue(
          itemField,
          itemVar,
          `${tag}_t${String(index)}`,
          context,
        )
        if (itemStep === null) return null

        steps.push(
          XmlProtocol.emitByteMatch(itemOpen),
          `let ${itemVar}`,
          itemStep,
          XmlProtocol.emitByteMatch(itemClose),
        )
        vars.push(itemVar)
      }

      if (field.items.length > 0) steps.push('depth -= 1')
      steps.push(`${value} = [${vars.join(', ')}]`)
      return steps.join('\n')
    }

    if (field instanceof MapField) {
      if (field.key.rules.length > 0 || field.value instanceof OptionalField) {
        return null
      }

      const keyVar = `mk_${tag}`
      const valVar = `mv_${tag}`
      const keyStep = XmlProtocol.emitReadValue(
        field.key,
        keyVar,
        `${tag}_mk`,
        context,
      )
      const valStep = XmlProtocol.emitReadValue(
        field.value,
        valVar,
        `${tag}_mv`,
        context,
      )
      if (keyStep === null || valStep === null) return null

      const entryOpen = XmlProtocol.textEncoder.encode('<item><item>')
      const entryMid = XmlProtocol.textEncoder.encode('</item><item>')
      const entryClose = XmlProtocol.textEncoder.encode('</item></item>')
      const maxLine =
        field.max === null
          ? ''
          : `if (${value}.size >= ${String(field.max)}) return null`
      const minLine =
        field.min === 0
          ? ''
          : `if (${value}.size < ${String(field.min)}) return null`
      return [
        `${value} = new Map()`,
        'depth += 2',
        `while (${XmlProtocol.emitByteCondition(entryOpen)}) {`,
        `if (depth > ${String(XmlProtocol.deepest)}) return null`,
        maxLine,
        `at += ${String(entryOpen.length)}`,
        `let ${keyVar}`,
        keyStep,
        `if (${keyVar} === '__proto__') return null`,
        XmlProtocol.emitByteMatch(entryMid),
        `let ${valVar}`,
        valStep,
        XmlProtocol.emitByteMatch(entryClose),
        `if (${value}.has(${keyVar})) return null`,
        `${value}.set(${keyVar}, ${valVar})`,
        '}',
        'depth -= 2',
        minLine,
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
          `if (depth >= ${String(XmlProtocol.deepest)}) return null`,
          'depth += 1',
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
          const openBytes = XmlProtocol.textEncoder.encode(`<${entry.name}>`)
          const closeBytes = XmlProtocol.textEncoder.encode(`</${entry.name}>`)
          if (subField instanceof OptionalField) {
            const innerStep = XmlProtocol.emitReadValue(
              subField.inner,
              fieldVar,
              `${subTag}_o`,
              context,
            )
            if (innerStep === null) return null

            nestedSteps.push(
              `let ${fieldVar} = null`,
              `if (${XmlProtocol.emitByteCondition(openBytes)}) {`,
              `at += ${String(openBytes.length)}`,
              innerStep,
              XmlProtocol.emitByteMatch(closeBytes),
              '}',
            )
          } else {
            const valueStep = XmlProtocol.emitReadValue(
              subField,
              fieldVar,
              subTag,
              context,
            )
            if (valueStep === null) return null

            nestedSteps.push(
              XmlProtocol.emitByteMatch(openBytes),
              `let ${fieldVar}`,
              valueStep,
              XmlProtocol.emitByteMatch(closeBytes),
            )
          }

          nestedFields.push(`${Compiled.key(entry.name)}: ${fieldVar}`)
          nestedArgs.push(fieldVar)
        }

        const build =
          nestedMaker === null
            ? `${typeParam}.from({ ${nestedFields.join(', ')} })`
            : `new ${makerParam}(${nestedArgs.join(', ')})`
        nestedSteps.push('depth -= 1', `return ${build}`)
        context.helpers.push(
          [`function ${helper}() {`, ...nestedSteps, '}'].join('\n'),
        )
      }

      return `${value} = ${helper}()\nif (${value} === null) return null`
    }

    return null
  }

  /**
   * Compiles a direct XML byte sizer and writer for supported schemas, or null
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
    const context: XmlWriteContext = {
      boundParameters: [],
      boundValues: [],
      boundHelpers: [],
      writeParameters: ['Failure', 'plain', 'utf8Write'],
      writeValues: [EncoderError, XmlShape.plain, TextProtocol.utf8Write],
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

    const rootOpen = XmlProtocol.textEncoder.encode(`<${name}>`)
    fixed += rootOpen.length
    writeSteps.push(...XmlProtocol.emitStaticLiteral(rootOpen, context))

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      if (field.rules.length > 0) return null

      const key = Compiled.key(entry.name)
      const valueName = `v${String(index)}`
      const tagName = String(index)
      const openBytes = XmlProtocol.textEncoder.encode(`<${entry.name}>`)
      const closeBytes = XmlProtocol.textEncoder.encode(`</${entry.name}>`)
      if (field instanceof OptionalField) {
        const inner = XmlProtocol.emitWriteValue(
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
          `size += ${String(openBytes.length + closeBytes.length + inner.fixed)}`,
          ...inner.bound,
          '}',
        )
        writeSteps.push(
          `const ${valueName} = packet[${key}]`,
          `if (${valueName} !== null) {`,
          ...XmlProtocol.emitStaticLiteral(openBytes, context),
          ...inner.write,
          ...XmlProtocol.emitStaticLiteral(closeBytes, context),
          '}',
        )
      } else {
        const step = XmlProtocol.emitWriteValue(
          field,
          valueName,
          tagName,
          'size',
          '-1',
          context,
        )
        if (step === null) return null

        fixed += openBytes.length + closeBytes.length + step.fixed
        if (step.bound.length > 0) {
          boundSteps.push(`const ${valueName} = packet[${key}]`, ...step.bound)
        }

        writeSteps.push(
          `const ${valueName} = packet[${key}]`,
          ...XmlProtocol.emitStaticLiteral(openBytes, context),
          ...step.write,
          ...XmlProtocol.emitStaticLiteral(closeBytes, context),
        )
      }
    }

    const rootClose = XmlProtocol.textEncoder.encode(
      `</${name}>${delimiter === 0x0a ? '\n' : '\0'}`,
    )
    fixed += rootClose.length
    writeSteps.push(...XmlProtocol.emitStaticLiteral(rootClose, context))
    writeSteps.push('return at - offset')

    const boundPreamble = [
      `let size = ${String(fixed)}`,
      'let depth = 0',
      ...context.boundHelpers,
    ]
    const writePreamble = [
      'let at = offset',
      'let depth = 0',
      ...context.writeHelpers,
    ]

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
   * Statements bounding and writing one XML field value, or null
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
    context: XmlWriteContext,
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
              ...XmlProtocol.emitWriteUint(`nu_${tag}`, tag),
            ]
          : XmlProtocol.emitWriteUint(value, tag)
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

    if (field instanceof TextField) {
      bindWriteField()
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      const contentCheck = field.hasContentCheck
        ? [
            `const cc_${tag} = ${fieldName}.checkContent(${value})`,
            `if (cc_${tag} !== null) throw new Failure(cc_${tag})`,
          ]
        : []
      return {
        fixed: 0,
        bound: [
          `if (typeof ${value} !== 'string') return -1`,
          `${sizeVar} += 3 * ${value}.length`,
        ],
        write: [
          `if (${checks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Text is invalid')`,
          ...contentCheck,
          `const sl_${tag} = ${value}.length`,
          `if (sl_${tag} > 0) {`,
          `if (sl_${tag} <= 256) {`,
          `const as_${tag} = at`,
          `let ac_${tag} = true`,
          `for (let i_${tag} = 0; i_${tag} < sl_${tag}; i_${tag}++) {`,
          `const c_${tag} = ${value}.charCodeAt(i_${tag})`,
          `if (c_${tag} === 0x26 || c_${tag} === 0x3c || c_${tag} === 0x3e) return ${failReturn}`,
          `if (c_${tag} < 0x20 || c_${tag} >= 0x80) { ac_${tag} = false; at = as_${tag}; break }`,
          `target[at++] = c_${tag}`,
          '}',
          `if (!ac_${tag}) {`,
          `if (!plain.test(${value})) return ${failReturn}`,
          `at += utf8Write.call(target, ${value}, at, 3 * sl_${tag})`,
          '}',
          '} else {',
          `if (!plain.test(${value})) return ${failReturn}`,
          `at += utf8Write.call(target, ${value}, at, 3 * sl_${tag})`,
          '}',
          '}',
        ],
      }
    }

    if (field instanceof UuidField) {
      const uuidParam = `uf_${tag}`
      context.writeParameters.push(uuidParam)
      context.writeValues.push(UuidField)
      return {
        fixed: 36,
        bound: [],
        write: [
          `if (typeof ${value} !== 'string' || !${uuidParam}.isValid(${value})) throw new Failure('UUID is invalid')`,
          `const un_${tag} = ${uuidParam}.normalise(${value})`,
          `for (let ui_${tag} = 0; ui_${tag} < 36; ui_${tag}++) target[at++] = un_${tag}.charCodeAt(ui_${tag})`,
        ],
      }
    }

    if (FlagsField.is(field)) {
      bindWriteField()
      let flagsFixed = 0
      const writeSteps: string[] = [
        `const fm_${tag} = ${fieldName}.pack(${value})`,
        `if (fm_${tag} < 0) throw new Failure('Flags are invalid')`,
      ]
      for (let index = 0; index < field.names.length; index++) {
        const name = field.names[index]
        if (name === undefined) return null

        const openBytes = XmlProtocol.textEncoder.encode(`<${name}>`)
        const closeBytes = XmlProtocol.textEncoder.encode(`</${name}>`)
        const bit = String((1 << index) >>> 0)
        flagsFixed += openBytes.length + closeBytes.length + 5
        writeSteps.push(
          ...XmlProtocol.emitStaticLiteral(openBytes, context),
          `if ((fm_${tag} & ${bit}) !== 0) { target[at] = 116; target[at + 1] = 114; target[at + 2] = 117; target[at + 3] = 101; at += 4 }`,
          'else { target[at] = 102; target[at + 1] = 97; target[at + 2] = 108; target[at + 3] = 115; target[at + 4] = 101; at += 5 }',
          ...XmlProtocol.emitStaticLiteral(closeBytes, context),
        )
      }

      return {
        fixed: flagsFixed,
        bound: [],
        write: writeSteps,
      }
    }

    if (field instanceof DateField) {
      return {
        fixed: 27,
        bound: [],
        write: [
          `if (!(${value} instanceof Date)) throw new Failure('Date is invalid')`,
          `const dm_${tag} = ${value}.getTime()`,
          `if (!Number.isFinite(dm_${tag})) throw new Failure('Date is invalid')`,
          `if (dm_${tag} < ${String(field.minMs)} || dm_${tag} > ${String(field.maxMs)}) throw new Failure('Date is out of range')`,
          `const ds_${tag} = ${value}.toISOString()`,
          `for (let di_${tag} = 0; di_${tag} < ds_${tag}.length; di_${tag}++) target[at++] = ds_${tag}.charCodeAt(di_${tag})`,
        ],
      }
    }

    if (ChoiceField.is(field)) {
      let maxLength = 0
      for (const choice of field.names) {
        if (!XmlShape.plain.test(choice)) return null
        const length = Buffer.byteLength(choice)
        if (length > maxLength) maxLength = length
      }

      bindWriteField()
      return {
        fixed: maxLength,
        bound: [],
        write: [
          `if (typeof ${value} !== 'string' || ${fieldName}.indexOf(${value}) < 0) throw new Failure('Choice is unknown')`,
          `at += utf8Write.call(target, ${value}, at, 3 * ${value}.length)`,
        ],
      }
    }

    if (field instanceof ListField) {
      if (field.item instanceof OptionalField) return null

      const itemVar = `li_${tag}`
      const inner = XmlProtocol.emitWriteValue(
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

      const itemOpen = XmlProtocol.textEncoder.encode('<item>')
      const itemClose = XmlProtocol.textEncoder.encode('</item>')
      const itemOverhead = itemOpen.length + itemClose.length + inner.fixed
      const boundLoop =
        inner.bound.length === 0
          ? [`${sizeVar} += ${value}.length * ${String(itemOverhead)}`]
          : [
              `${sizeVar} += ${value}.length * ${String(itemOverhead)}`,
              `for (let bi_${tag} = 0; bi_${tag} < ${value}.length; bi_${tag}++) {`,
              `const ${itemVar} = ${value}[bi_${tag}]`,
              ...inner.bound,
              '}',
            ]
      return {
        fixed: 0,
        bound: [`if (!Array.isArray(${value})) return -1`, ...boundLoop],
        write: [
          `if (${listChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'List is invalid')`,
          `for (let idx_${tag} = 0; idx_${tag} < ${value}.length; idx_${tag}++) {`,
          `const ${itemVar} = ${value}[idx_${tag}]`,
          ...XmlProtocol.emitStaticLiteral(itemOpen, context),
          ...inner.write,
          ...XmlProtocol.emitStaticLiteral(itemClose, context),
          '}',
        ],
      }
    }

    if (field instanceof SetField) {
      if (field.item instanceof OptionalField) return null

      const itemVar = `si_${tag}`
      const inner = XmlProtocol.emitWriteValue(
        field.item,
        itemVar,
        `${tag}_s`,
        sizeVar,
        failReturn,
        context,
      )
      if (inner === null) return null

      bindWriteField()
      const setChecks = [`!(${value} instanceof Set)`]
      if (field.min > 0) {
        setChecks.push(`${value}.size < ${String(field.min)}`)
      }

      if (field.max !== null) {
        setChecks.push(`${value}.size > ${String(field.max)}`)
      }

      const itemOpen = XmlProtocol.textEncoder.encode('<item>')
      const itemClose = XmlProtocol.textEncoder.encode('</item>')
      const itemOverhead = itemOpen.length + itemClose.length + inner.fixed
      const boundLoop =
        inner.bound.length === 0
          ? [`${sizeVar} += ${value}.size * ${String(itemOverhead)}`]
          : [
              `${sizeVar} += ${value}.size * ${String(itemOverhead)}`,
              `for (const ${itemVar} of ${value}) {`,
              ...inner.bound,
              '}',
            ]
      return {
        fixed: 0,
        bound: [`if (!(${value} instanceof Set)) return -1`, ...boundLoop],
        write: [
          `if (${setChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Set is invalid')`,
          `for (const ${itemVar} of ${value}) {`,
          ...XmlProtocol.emitStaticLiteral(itemOpen, context),
          ...inner.write,
          ...XmlProtocol.emitStaticLiteral(itemClose, context),
          '}',
        ],
      }
    }

    if (field instanceof BigIntField) {
      bindWriteField()
      const minParam = `bmin_${tag}`
      const maxParam = `bmax_${tag}`
      context.writeParameters.push(minParam, maxParam)
      context.writeValues.push(field.min, field.max)
      return {
        fixed: 21,
        bound: [],
        write: [
          `if (typeof ${value} !== 'bigint' || ${value} < ${minParam} || ${value} > ${maxParam}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Bigint is invalid')`,
          `const bs_${tag} = ${value}.toString()`,
          `for (let bi_${tag} = 0; bi_${tag} < bs_${tag}.length; bi_${tag}++) target[at++] = bs_${tag}.charCodeAt(bi_${tag})`,
        ],
      }
    }

    if (field instanceof BytesField) {
      bindWriteField()
      const checks = [`!(${value} instanceof Uint8Array)`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      return {
        fixed: 0,
        bound: [
          `if (!(${value} instanceof Uint8Array)) return -1`,
          `${sizeVar} += 4 * Math.ceil(${value}.length / 3)`,
        ],
        write: [
          `if (${checks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Bytes are invalid')`,
          `const b64_${tag} = ${value}.toBase64()`,
          `if (b64_${tag}.length > 0) at += utf8Write.call(target, b64_${tag}, at, b64_${tag}.length)`,
        ],
      }
    }

    if (TupleField.is(field)) {
      const itemOpen = XmlProtocol.textEncoder.encode('<item>')
      const itemClose = XmlProtocol.textEncoder.encode('</item>')
      const boundSteps: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) return -1`,
      ]
      const writeSteps: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) throw new Failure('Tuple is invalid')`,
      ]
      let tupleFixed = 0
      for (let index = 0; index < field.items.length; index++) {
        const itemField = field.items[index]
        if (itemField === undefined || itemField instanceof OptionalField) {
          return null
        }

        const itemVar = `ti_${tag}_${String(index)}`
        const inner = XmlProtocol.emitWriteValue(
          itemField,
          itemVar,
          `${tag}_t${String(index)}`,
          sizeVar,
          failReturn,
          context,
        )
        if (inner === null) return null

        tupleFixed += itemOpen.length + itemClose.length + inner.fixed
        if (inner.bound.length > 0) {
          boundSteps.push(
            `const ${itemVar} = ${value}[${String(index)}]`,
            ...inner.bound,
          )
        }

        writeSteps.push(
          `const ${itemVar} = ${value}[${String(index)}]`,
          ...XmlProtocol.emitStaticLiteral(itemOpen, context),
          ...inner.write,
          ...XmlProtocol.emitStaticLiteral(itemClose, context),
        )
      }

      return {
        fixed: tupleFixed,
        bound: boundSteps,
        write: writeSteps,
      }
    }

    if (field instanceof MapField) {
      if (field.key.rules.length > 0 || field.value instanceof OptionalField) {
        return null
      }

      const keyVar = `mk_${tag}`
      const valVar = `mv_${tag}`
      const keyPlan = XmlProtocol.emitWriteValue(
        field.key,
        keyVar,
        `${tag}_mk`,
        sizeVar,
        failReturn,
        context,
      )
      const valPlan = XmlProtocol.emitWriteValue(
        field.value,
        valVar,
        `${tag}_mv`,
        sizeVar,
        failReturn,
        context,
      )
      if (keyPlan === null || valPlan === null) return null

      bindWriteField()
      const mapChecks = [`!(${value} instanceof Map)`]
      if (field.min > 0) mapChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        mapChecks.push(`${value}.size > ${String(field.max)}`)
      }

      const entryOpen = XmlProtocol.textEncoder.encode('<item><item>')
      const entryMid = XmlProtocol.textEncoder.encode('</item><item>')
      const entryClose = XmlProtocol.textEncoder.encode('</item></item>')
      const entryFixed =
        entryOpen.length +
        entryMid.length +
        entryClose.length +
        keyPlan.fixed +
        valPlan.fixed
      const entryBound =
        keyPlan.bound.length === 0 && valPlan.bound.length === 0
          ? [`${sizeVar} += ${value}.size * ${String(entryFixed)}`]
          : [
              `${sizeVar} += ${value}.size * ${String(entryFixed)}`,
              `for (const [${keyVar}, ${valVar}] of ${value}) {`,
              ...keyPlan.bound,
              ...valPlan.bound,
              '}',
            ]
      return {
        fixed: 0,
        bound: [`if (!(${value} instanceof Map)) return -1`, ...entryBound],
        write: [
          `if (${mapChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Map is invalid')`,
          `for (const [${keyVar}, ${valVar}] of ${value}) {`,
          `if (${keyVar} === '__proto__') throw new Failure('Key is invalid')`,
          ...XmlProtocol.emitStaticLiteral(entryOpen, context),
          ...keyPlan.write,
          ...XmlProtocol.emitStaticLiteral(entryMid, context),
          ...valPlan.write,
          ...XmlProtocol.emitStaticLiteral(entryClose, context),
          '}',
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
          `if (depth >= ${String(XmlProtocol.deepest)}) return -1`,
          'depth += 1',
        ]
        const nestedWriteSteps: string[] = [
          "if (typeof packet !== 'object' || packet === null) throw new Failure('Packet is invalid')",
          `if (depth >= ${String(XmlProtocol.deepest)}) throw new Failure('Value is too deep')`,
          'depth += 1',
        ]
        let nestedFixed = 0

        for (let index = 0; index < nestedSchema.entries.length; index++) {
          const entry = nestedSchema.entries[index]
          if (entry === undefined) continue

          const subField = entry.field
          if (subField.rules.length > 0) return null

          const subKey = Compiled.key(entry.name)
          const subVar = `nv_${String(helperId)}_${String(index)}`
          const subTag = `n${String(helperId)}_${String(index)}`
          const openBytes = XmlProtocol.textEncoder.encode(`<${entry.name}>`)
          const closeBytes = XmlProtocol.textEncoder.encode(`</${entry.name}>`)
          if (subField instanceof OptionalField) {
            const inner = XmlProtocol.emitWriteValue(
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
              `local += ${String(openBytes.length + closeBytes.length + inner.fixed)}`,
              ...inner.bound,
              '}',
            )
            nestedWriteSteps.push(
              `const ${subVar} = packet[${subKey}]`,
              `if (${subVar} !== null) {`,
              ...XmlProtocol.emitStaticLiteral(openBytes, context),
              ...inner.write,
              ...XmlProtocol.emitStaticLiteral(closeBytes, context),
              '}',
            )
          } else {
            const step = XmlProtocol.emitWriteValue(
              subField,
              subVar,
              subTag,
              'local',
              'false',
              context,
            )
            if (step === null) return null

            nestedFixed += openBytes.length + closeBytes.length + step.fixed
            if (step.bound.length > 0) {
              nestedBoundSteps.push(
                `const ${subVar} = packet[${subKey}]`,
                ...step.bound,
              )
            }

            nestedWriteSteps.push(
              `const ${subVar} = packet[${subKey}]`,
              ...XmlProtocol.emitStaticLiteral(openBytes, context),
              ...step.write,
              ...XmlProtocol.emitStaticLiteral(closeBytes, context),
            )
          }
        }

        nestedBoundSteps.splice(3, 0, `let local = ${String(nestedFixed)}`)
        nestedBoundSteps.push('depth -= 1', 'return local')
        nestedWriteSteps.push('depth -= 1', 'return true')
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
    context: XmlWriteContext,
  ): string[] {
    const chunkName = `c${String(context.nextChunk++)}`
    if (chunk.length > 24) {
      context.writeParameters.push(chunkName)
      context.writeValues.push(chunk)
    }

    return XmlProtocol.emitStaticBytes(chunk, chunkName)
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
   * Boolean expression checking the next bytes match a constant tag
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
   * Statements reading an ASCII integer off XML bytes into an existing variable
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitReadInteger(
    field: NumberField,
    value: string,
    tag: string,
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
      `${value} = d${tag}`,
      'at += 1',
      `if (d${tag} === 0) {`,
      field.min < 0
        ? `if (s${tag} || at >= end || bytes[at] !== 0x3c) return null`
        : 'if (at >= end || bytes[at] !== 0x3c) return null',
      '} else {',
      `let c${tag} = 1`,
      'while (at < end) {',
      `const n${tag} = bytes[at]`,
      `if (n${tag} === 0x3c) break`,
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
   * Statements reading a floating-point number off XML bytes into an existing variable
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitReadFloat(
    field: NumberField,
    value: string,
    tag: string,
  ): string {
    const min = String(field.min)
    const max = String(field.max)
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
      `if (at - fs_${tag} > 32 || at >= end || bytes[at] !== 0x3c) return null`,
      `${value} = Number(latin1Slice.call(bytes, fs_${tag}, at))`,
      `if (!Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}) return null`,
    ].join('\n')
  }

  /**
   * Statements reading any finite floating-point number off XML bytes
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitReadAnyFloat(value: string, tag: string): string {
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
      `if (at - fs_${tag} > 32 || at >= end || bytes[at] !== 0x3c) return null`,
      `${value} = Number(latin1Slice.call(bytes, fs_${tag}, at))`,
      `if (!Number.isFinite(${value})) return null`,
    ].join('\n')
  }

  /**
   * Statements reading unescaped XML element text off bytes into an existing variable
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
      `if (b${tag} === 0x3c) break`,
      `if (b${tag} === 0x26 || b${tag} === 0x3e || b${tag} < 0x20 || b${tag} === 0xef) return null`,
      `h${tag} |= b${tag}`,
      'at += 1',
      '}',
      'if (at >= end) return null',
      `${value} = (h${tag} & 0x80) === 0 ? latin1Slice.call(bytes, s${tag}, at) : utf8Slice.call(bytes, s${tag}, at)`,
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
        'let total = 0',
        'for (const ignored in root) total += 1',
        `if (total !== ${String(entries.length)}) Xml.rejectExtra(root)`,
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
        emit: value,
      }
    }

    if (field instanceof TextField) {
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      const lengthCheck = `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Text is invalid')`
      const contentCheck = field.hasContentCheck
        ? `\nconst cc_${value} = ${owner}.checkContent(${value})\nif (cc_${value} !== null) throw new Failure(cc_${value})`
        : ''
      return {
        check: `${lengthCheck}${contentCheck}`,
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
    if (field instanceof TextField) {
      const checks: string[] = []
      if (field.min > 0) checks.push(`${raw}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${raw}.length > ${String(field.max)}`)
      }

      const lines: string[] = []
      if (checks.length > 0) {
        lines.push(
          `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${raw}) ?? 'Text is invalid')`,
        )
      }

      if (field.hasContentCheck) {
        lines.push(
          `const cc_${value} = ${owner}.checkContent(${raw})`,
          `if (cc_${value} !== null) throw new Failure(cc_${value})`,
        )
      }

      lines.push(`const ${value} = ${raw}`)
      return lines.join('\n')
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

    if (field instanceof QuantizedField) {
      return [
        `if (!decimal.test(${raw})) throw new Failure(${owner}.refusal(${raw}) ?? 'Number is invalid')`,
        `const qn_${value} = Number(${raw})`,
        `if (!Number.isFinite(qn_${value})) throw new Failure(${owner}.refusal(qn_${value}) ?? 'Number is not finite')`,
        `const ${value} = ${owner}.quantize(qn_${value})`,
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
