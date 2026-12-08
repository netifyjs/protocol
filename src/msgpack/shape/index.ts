import { ByteBuf, EncoderError } from '@netifyjs/netify'

import { Compiled } from '../../compiled/index.ts'
import { BooleanField } from '../../field/boolean/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { NumberField } from '../../field/number/index.ts'
import { TextField } from '../../field/text/index.ts'
import { Packet } from '../../packet/index.ts'
import type { SchemaType } from '../../schema/index.ts'

/**
 * Bun's native UTF-8 encoder into a byte range
 */
type Utf8Write = (
  this: Uint8Array,
  text: string,
  offset: number,
  length: number,
) => number

/**
 * Bun's native UTF-8 decoder on a byte range
 */
type Utf8Slice = (this: Uint8Array, start: number, end: number) => string

/**
 * Where Bun keeps its native UTF-8 helpers
 */
type Utf8Source = {
  /**
   * Encodes text at an offset
   */
  readonly utf8Write: Utf8Write

  /**
   * Decodes a byte range
   */
  readonly utf8Slice: Utf8Slice
}

/**
 * Most bytes a packet's MessagePack body takes
 */
type Bound = (packet: object) => number

/**
 * Writes a packet's MessagePack body into a target array and says how many bytes it took
 */
type Encode = (packet: object, target: Uint8Array, offset: number) => number

/**
 * Reads a packet straight off MessagePack map entries, or null
 */
type Decode<P> = (bytes: Uint8Array, start: number, end: number) => P | null

/**
 * Compiled direct MessagePack codec for a primitive schema
 * @class
 */
export class MessagePackShape<P = object> {
  /**
   * Encodes UTF-8 straight into any Uint8Array
   */
  private static readonly utf8Write: Utf8Write = (
    Buffer.prototype as unknown as Utf8Source
  ).utf8Write

  /**
   * Decodes UTF-8 straight from any Uint8Array
   */
  private static readonly utf8Slice: Utf8Slice = (
    Buffer.prototype as unknown as Utf8Source
  ).utf8Slice

  /**
   * Encodes short static key strings once at registration
   */
  private static readonly textEncoder: TextEncoder = new TextEncoder()

  /**
   * Largest small copy made with new Uint8Array and copyBytes
   */
  private static readonly smallCopy: number = 192

  /**
   * Total entries in the wire map, packet tag included
   */
  public readonly entries: number

  /**
   * Computes an upper bound on the encoded body size
   */
  private readonly measurer: Bound

  /**
   * Writes the packet body straight into a target array
   */
  private readonly encoder: Encode

  /**
   * Reads the remaining map fields straight into a packet, or null
   */
  private readonly decoder: Decode<P> | null

  /**
   * @param entries total entries in the wire map
   * @param measurer computes an upper bound on the body size
   * @param encoder writes the body straight into a target array
   * @param decoder fast-path decoder, or null
   */
  private constructor(
    entries: number,
    measurer: Bound,
    encoder: Encode,
    decoder: Decode<P> | null,
  ) {
    this.entries = entries
    this.measurer = measurer
    this.encoder = encoder
    this.decoder = decoder
  }

  /**
   * Compiles a direct MessagePack shape for a primitive schema, or null
   * @param tag property naming the packet's type
   * @param name the packet's wire name
   * @param type the packet class
   */
  public static of<P>(
    tag: string,
    name: string,
    type: SchemaType<P>,
  ): MessagePackShape<P> | null {
    const schema = type.schema
    const fields = schema.entries
    const total = 1 + fields.length
    if (total > 15) return null

    const tagBytes = MessagePackShape.encodeKey(tag)
    const nameBytes = MessagePackShape.encodeKey(name)
    if (tagBytes === null || nameBytes === null) return null

    const keyBytes: Uint8Array[] = []
    for (const entry of fields) {
      const encoded = MessagePackShape.encodeKey(entry.name)
      if (encoded === null) return null

      keyBytes.push(encoded)
    }

    const headParts: Uint8Array[] = [
      Uint8Array.of(0x80 | total),
      tagBytes,
      nameBytes,
    ]
    const firstKey = keyBytes[0]
    if (firstKey !== undefined) headParts.push(firstKey)

    const head = MessagePackShape.join(headParts)
    const measurer = MessagePackShape.compileBound(head, keyBytes, type)
    if (measurer === null) return null

    const encoder = MessagePackShape.compileEncode(head, keyBytes, type)
    if (encoder === null) return null

    const decoder = MessagePackShape.compileDecode<P>(keyBytes, type)
    return new MessagePackShape<P>(total, measurer, encoder, decoder)
  }

  /**
   * Encodes a short string as a MessagePack fixstr, or null
   * @param text any key or packet name
   */
  public static encodeKey(text: string): Uint8Array | null {
    const raw = MessagePackShape.textEncoder.encode(text)
    if (raw.length > 31) return null

    const bytes = new Uint8Array(1 + raw.length)
    bytes[0] = 0xa0 | raw.length
    bytes.set(raw, 1)
    return bytes
  }

  /**
   * Writes a string into a target buffer at offset and returns the next offset
   * @param target where the bytes go
   * @param at index to write at
   * @param value text to encode
   */
  public static writeString(
    target: Uint8Array,
    at: number,
    value: string,
  ): number {
    const length = value.length
    const most = 3 * length
    const reserved =
      length < 0x20 ? 1 : length < 0x100 ? 2 : length < 0x10000 ? 3 : 5
    const size = MessagePackShape.utf8Write.call(
      target,
      value,
      at + reserved,
      most,
    )
    const header = size < 0x20 ? 1 : size < 0x100 ? 2 : size < 0x10000 ? 3 : 5

    if (header !== reserved) {
      target.copyWithin(at + header, at + reserved, at + reserved + size)
    }

    if (header === 1) {
      target[at] = 0xa0 | size
    } else if (header === 2) {
      target[at] = 0xd9
      target[at + 1] = size
    } else if (header === 3) {
      target[at] = 0xda
      target[at + 1] = size >>> 8
      target[at + 2] = size
    } else {
      target[at] = 0xdb
      target[at + 1] = size >>> 24
      target[at + 2] = size >>> 16
      target[at + 3] = size >>> 8
      target[at + 4] = size
    }

    return at + header + size
  }

  /**
   * Writes binary bytes into a target buffer at offset and returns the next offset
   * @param target where the bytes go
   * @param at index to write at
   * @param value raw bytes to encode
   */
  public static writeBytes(
    target: Uint8Array,
    at: number,
    value: Uint8Array,
  ): number {
    const size = value.length
    let header: number
    if (size < 0x100) {
      target[at] = 0xc4
      target[at + 1] = size
      header = 2
    } else if (size < 0x10000) {
      target[at] = 0xc5
      target[at + 1] = size >>> 8
      target[at + 2] = size
      header = 3
    } else {
      target[at] = 0xc6
      target[at + 1] = size >>> 24
      target[at + 2] = size >>> 16
      target[at + 3] = size >>> 8
      target[at + 4] = size
      header = 5
    }

    if (size >= 24) target.set(value, at + header)
    else ByteBuf.copyBytes(value, 0, target, at + header, size)

    return at + header + size
  }

  /**
   * Copies raw bytes out of a MessagePack buffer
   * @param bytes backing buffer
   * @param start first byte
   * @param size byte count
   */
  public static copySlice(
    bytes: Uint8Array,
    start: number,
    size: number,
  ): Uint8Array {
    if (size > MessagePackShape.smallCopy) {
      return bytes.slice(start, start + size)
    }

    const copy = new Uint8Array(size)
    ByteBuf.copyBytes(bytes, start, copy, 0, size)
    return copy
  }

  /**
   * Most bytes a packet's MessagePack body can take
   * @param packet what's being sent
   */
  public bound(packet: object): number {
    return this.measurer(packet)
  }

  /**
   * Writes the packet's MessagePack body straight into a target array
   * @param packet what's being sent
   * @param target where it goes
   * @param offset first byte
   */
  public write(packet: object, target: Uint8Array, offset: number): number {
    return this.encoder(packet, target, offset)
  }

  /**
   * Reads a packet straight off remaining map entries, or null
   * @param bytes backing buffer
   * @param start first byte after the packet name
   * @param end index just past the packet
   */
  public read(bytes: Uint8Array, start: number, end: number): P | null {
    return this.decoder === null ? null : this.decoder(bytes, start, end)
  }

  /**
   * Compiles the upper-bound body sizer, or null
   * @param head pre-encoded prefix bytes
   * @param keyBytes pre-encoded key bytes per field
   * @param type the packet class
   */
  private static compileBound<P>(
    head: Uint8Array,
    keyBytes: readonly Uint8Array[],
    type: SchemaType<P>,
  ): Bound | null {
    let fixed = head.length
    for (let index = 1; index < keyBytes.length; index++) {
      fixed += keyBytes[index]?.length ?? 0
    }

    const parts: string[] = [String(fixed)]
    for (const entry of type.schema.entries) {
      const field = entry.field
      if (field.rules.length > 0) return null

      const value = `packet[${Compiled.key(entry.name)}]`
      if (field instanceof NumberField && field.whole) {
        if (field.kind === 'varint' || field.kind === 'varuint') return null
        fixed += 5
        continue
      }

      if (field instanceof BooleanField) {
        fixed += 1
        continue
      }

      if (field instanceof TextField && field.pattern === null) {
        parts.push(
          `(5 + (typeof ${value} === 'string' ? 3 * ${value}.length : 0))`,
        )
        continue
      }

      if (field instanceof BytesField) {
        parts.push(
          `(5 + (${value} instanceof Uint8Array ? ${value}.length : 0))`,
        )
        continue
      }

      return null
    }

    parts[0] = String(fixed)
    return Compiled.build<Bound>(
      [],
      [],
      `return function bound(packet) {\nreturn ${parts.join(' + ')}\n}`,
    )
  }

  /**
   * Compiles the direct MessagePack body encoder, or null
   * @param head pre-encoded prefix bytes
   * @param keyBytes pre-encoded key bytes per field
   * @param type the packet class
   */
  private static compileEncode<P>(
    head: Uint8Array,
    keyBytes: readonly Uint8Array[],
    type: SchemaType<P>,
  ): Encode | null {
    const schema = type.schema
    const entries = schema.entries
    const parameters: string[] = ['schema', 'Failure', 'Shape', 'Buf', 'head']
    const values: unknown[] = [
      schema,
      EncoderError,
      MessagePackShape,
      ByteBuf,
      head,
    ]
    const checks: string[] =
      schema.rules.length > 0
        ? [
            'const reason = schema.breach(packet)',
            'if (reason !== null) throw new Failure(reason)',
          ]
        : []
    const writes: string[] = [
      'let at = offset',
      ...MessagePackShape.emitCopy('head', head.length),
    ]

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const field = entry.field
      if (field.rules.length > 0) return null

      const valueName = `v${String(index)}`
      const fieldName = `f${String(index)}`
      parameters.push(fieldName)
      values.push(field)
      checks.push(`const ${valueName} = packet[${Compiled.key(entry.name)}]`)

      if (index > 0) {
        const keyBuffer = keyBytes[index]
        if (keyBuffer === undefined) return null

        const keyName = `k${String(index)}`
        parameters.push(keyName)
        values.push(keyBuffer)
        writes.push(...MessagePackShape.emitCopy(keyName, keyBuffer.length))
      }

      if (field instanceof NumberField && field.whole) {
        if (field.kind === 'varint' || field.kind === 'varuint') return null

        const min = String(field.min)
        const max = String(field.max)
        const check =
          field.kind === 'uint32'
            ? `typeof ${valueName} !== 'number' || (${valueName} >>> 0) !== ${valueName} || ${valueName} < ${min} || ${valueName} > ${max}`
            : `typeof ${valueName} !== 'number' || (${valueName} | 0) !== ${valueName} || ${valueName} < ${min} || ${valueName} > ${max}`
        checks.push(
          `if (${check}) throw new Failure(${fieldName}.refusal(${valueName}) ?? 'Number is invalid')`,
        )
        writes.push(MessagePackShape.emitInt(field, valueName))
        continue
      }

      if (field instanceof BooleanField) {
        checks.push(
          `if (typeof ${valueName} !== 'boolean') throw new Failure(${fieldName}.refusal(${valueName}) ?? 'Boolean is invalid')`,
        )
        writes.push(`target[at++] = ${valueName} ? 0xc3 : 0xc2`)
        continue
      }

      if (field instanceof TextField && field.pattern === null) {
        const textChecks = [`typeof ${valueName} !== 'string'`]
        if (field.min > 0) {
          textChecks.push(`${valueName}.length < ${String(field.min)}`)
        }

        if (field.max !== null) {
          textChecks.push(`${valueName}.length > ${String(field.max)}`)
        }

        checks.push(
          `if (${textChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${valueName}) ?? 'Text is invalid')`,
        )
        writes.push(`at = Shape.writeString(target, at, ${valueName})`)
        continue
      }

      if (field instanceof BytesField) {
        const byteChecks = [`!(${valueName} instanceof Uint8Array)`]
        if (field.min > 0) {
          byteChecks.push(`${valueName}.length < ${String(field.min)}`)
        }

        if (field.max !== null) {
          byteChecks.push(`${valueName}.length > ${String(field.max)}`)
        }

        checks.push(
          `if (${byteChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${valueName}) ?? 'Bytes are invalid')`,
        )
        writes.push(`at = Shape.writeBytes(target, at, ${valueName})`)
        continue
      }

      return null
    }

    writes.push('return at - offset')

    return Compiled.build<Encode>(
      parameters,
      values,
      [
        'return function write(packet, target, offset) {',
        ...checks,
        ...writes,
        '}',
      ].join('\n'),
    )
  }

  /**
   * Compiles the fast-path direct decoder for fields in schema order, or null
   * @param keyBytes pre-encoded key bytes per field
   * @param type the packet class
   */
  private static compileDecode<P>(
    keyBytes: readonly Uint8Array[],
    type: SchemaType<P>,
  ): Decode<P> | null {
    const schema = type.schema
    if (schema.rules.length > 0) return null

    const entries = schema.entries
    const maker = Packet.maker<P>(type)
    const parameters: string[] = ['type', 'utf8Slice', 'Shape']
    const values: unknown[] = [
      type,
      MessagePackShape.utf8Slice,
      MessagePackShape,
    ]
    if (maker !== null) {
      parameters.push('make')
      values.push(maker)
    }

    const steps: string[] = ['let at = start']
    const fields: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      const key = keyBytes[index]
      if (entry === undefined || key === undefined) return null

      const field = entry.field
      if (field.rules.length > 0) return null

      const valueName = `v${String(index)}`
      steps.push(MessagePackShape.emitKeyMatch(key))

      if (field instanceof NumberField && field.whole && field.min >= 0) {
        if (field.kind === 'varint' || field.kind === 'varuint') return null

        steps.push(MessagePackShape.emitReadUint(field, valueName))
      } else if (field instanceof BooleanField) {
        steps.push(
          `if (at >= end) return null`,
          `const b${String(index)} = bytes[at++]`,
          `if (b${String(index)} !== 0xc2 && b${String(index)} !== 0xc3) return null`,
          `const ${valueName} = b${String(index)} === 0xc3`,
        )
      } else if (field instanceof TextField && field.pattern === null) {
        steps.push(MessagePackShape.emitReadString(field, valueName, index))
      } else if (field instanceof BytesField) {
        steps.push(MessagePackShape.emitReadBytes(field, valueName, index))
      } else {
        return null
      }

      fields.push(`${Compiled.key(entry.name)}: ${valueName}`)
      args.push(valueName)
    }

    steps.push('if (at !== end) return null')
    steps.push(
      maker === null
        ? `return type.from({ ${fields.join(', ')} })`
        : `return new make(${args.join(', ')})`,
    )

    return Compiled.build<Decode<P>>(
      parameters,
      values,
      ['return function read(bytes, start, end) {', ...steps, '}'].join('\n'),
    )
  }

  /**
   * Statements copying a constant byte array into target at at
   * @param variable bound Uint8Array variable name
   * @param length byte count
   */
  private static emitCopy(variable: string, length: number): string[] {
    if (length >= 24) {
      return [`target.set(${variable}, at)`, `at += ${String(length)}`]
    }

    if (length <= 8) {
      const lines: string[] = []
      for (let index = 0; index < length; index++) {
        lines.push(
          `target[at + ${String(index)}] = ${variable}[${String(index)}]`,
        )
      }

      lines.push(`at += ${String(length)}`)
      return lines
    }

    return [
      `Buf.copyBytes(${variable}, 0, target, at, ${String(length)})`,
      `at += ${String(length)}`,
    ]
  }

  /**
   * Statements writing a validated 32-bit integer in smallest MessagePack form
   * @param field the number field
   * @param value local variable holding the integer
   */
  private static emitInt(field: NumberField, value: string): string {
    if (field.min >= 0) {
      if (field.max < 0x80) return `target[at++] = ${value}`
      if (field.max < 0x100) {
        return [
          `if (${value} < 0x80) target[at++] = ${value}`,
          `else { target[at++] = 0xcc; target[at++] = ${value} }`,
        ].join('\n')
      }

      if (field.max < 0x10000) {
        return [
          `if (${value} < 0x80) target[at++] = ${value}`,
          `else if (${value} < 0x100) { target[at++] = 0xcc; target[at++] = ${value} }`,
          `else { target[at++] = 0xcd; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
        ].join('\n')
      }

      return [
        `if (${value} < 0x80) target[at++] = ${value}`,
        `else if (${value} < 0x100) { target[at++] = 0xcc; target[at++] = ${value} }`,
        `else if (${value} < 0x10000) { target[at++] = 0xcd; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
        `else { target[at++] = 0xce; target[at++] = ${value} >>> 24; target[at++] = ${value} >>> 16; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
      ].join('\n')
    }

    return [
      `if (${value} >= 0) {`,
      `if (${value} < 0x80) target[at++] = ${value}`,
      `else if (${value} < 0x100) { target[at++] = 0xcc; target[at++] = ${value} }`,
      `else if (${value} < 0x10000) { target[at++] = 0xcd; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
      `else { target[at++] = 0xce; target[at++] = ${value} >>> 24; target[at++] = ${value} >>> 16; target[at++] = ${value} >>> 8; target[at++] = ${value} }`,
      `} else if (${value} >= -0x20) {`,
      `target[at++] = ${value} & 0xff`,
      `} else if (${value} >= -0x80) {`,
      `target[at++] = 0xd0; target[at++] = ${value} & 0xff`,
      `} else if (${value} >= -0x8000) {`,
      `target[at++] = 0xd1; target[at++] = (${value} >>> 8) & 0xff; target[at++] = ${value} & 0xff`,
      `} else {`,
      `target[at++] = 0xd2; target[at++] = (${value} >>> 24) & 0xff; target[at++] = (${value} >>> 16) & 0xff; target[at++] = (${value} >>> 8) & 0xff; target[at++] = ${value} & 0xff`,
      `}`,
    ].join('\n')
  }

  /**
   * Statements checking the next bytes match a pre-encoded key
   * @param key pre-encoded fixstr bytes
   */
  private static emitKeyMatch(key: Uint8Array): string {
    const length = key.length
    const checks: string[] = [`at + ${String(length)} > end`]
    for (let index = 0; index < length; index++) {
      checks.push(`bytes[at + ${String(index)}] !== ${String(key[index] ?? 0)}`)
    }

    return `if (${checks.join(' || ')}) return null\nat += ${String(length)}`
  }

  /**
   * Statements decoding an unsigned 32-bit or smaller integer
   * @param field the number field
   * @param value local variable to receive it
   */
  private static emitReadUint(field: NumberField, value: string): string {
    const head = `h_${value}`
    const min = String(field.min)
    const max = String(field.max)
    return [
      `if (at >= end) return null`,
      `const ${head} = bytes[at++]`,
      `let ${value}`,
      `if (${head} < 0x80) ${value} = ${head}`,
      `else if (${head} === 0xcc) { if (at >= end) return null; ${value} = bytes[at++] }`,
      `else if (${head} === 0xcd) { if (at + 2 > end) return null; ${value} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else if (${head} === 0xce) { if (at + 4 > end) return null; ${value} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
      `else return null`,
      `if (${value} < ${min} || ${value} > ${max}) return null`,
    ].join('\n')
  }

  /**
   * Statements decoding a MessagePack string
   * @param field the text field
   * @param value local variable to receive it
   * @param index field index for unique temporary names
   */
  private static emitReadString(
    field: TextField,
    value: string,
    index: number,
  ): string {
    const tag = String(index)
    const checks: string[] = []
    if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
    if (field.max !== null) {
      checks.push(`${value}.length > ${String(field.max)}`)
    }

    return [
      `if (at >= end) return null`,
      `const sh${tag} = bytes[at++]`,
      `let sl${tag}`,
      `if ((sh${tag} & 0xe0) === 0xa0) sl${tag} = sh${tag} & 0x1f`,
      `else if (sh${tag} === 0xd9) { if (at >= end) return null; sl${tag} = bytes[at++] }`,
      `else if (sh${tag} === 0xda) { if (at + 2 > end) return null; sl${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else return null`,
      `if (at + sl${tag} > end) return null`,
      `const ${value} = utf8Slice.call(bytes, at, at + sl${tag})`,
      `at += sl${tag}`,
      ...(checks.length === 0
        ? []
        : [`if (${checks.join(' || ')}) return null`]),
    ].join('\n')
  }

  /**
   * Statements decoding a MessagePack bin value
   * @param field the bytes field
   * @param value local variable to receive it
   * @param index field index for unique temporary names
   */
  private static emitReadBytes(
    field: BytesField,
    value: string,
    index: number,
  ): string {
    const tag = String(index)
    const checks: string[] = []
    if (field.min > 0) checks.push(`bl${tag} < ${String(field.min)}`)
    if (field.max !== null) checks.push(`bl${tag} > ${String(field.max)}`)

    return [
      `if (at >= end) return null`,
      `const bh${tag} = bytes[at++]`,
      `let bl${tag}`,
      `if (bh${tag} === 0xc4) { if (at >= end) return null; bl${tag} = bytes[at++] }`,
      `else if (bh${tag} === 0xc5) { if (at + 2 > end) return null; bl${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else return null`,
      `if (at + bl${tag} > end) return null`,
      ...(checks.length === 0
        ? []
        : [`if (${checks.join(' || ')}) return null`]),
      `const ${value} = Shape.copySlice(bytes, at, bl${tag})`,
      `at += bl${tag}`,
    ].join('\n')
  }

  /**
   * Joins several small byte arrays into one
   * @param parts byte arrays in order
   */
  private static join(parts: readonly Uint8Array[]): Uint8Array {
    let length = 0
    for (const part of parts) length += part.length

    const joined = new Uint8Array(length)
    let offset = 0
    for (const part of parts) {
      joined.set(part, offset)
      offset += part.length
    }

    return joined
  }
}
