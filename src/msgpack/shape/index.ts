import { ByteBuf, EncoderError } from '@netifyjs/netify'

import { Compiled } from '../../compiled/index.ts'
import type { FieldType } from '../../field/base/index.ts'
import { BigIntField } from '../../field/bigint/index.ts'
import { BooleanField } from '../../field/boolean/index.ts'
import { BytesField } from '../../field/bytes/index.ts'
import { ChoiceField } from '../../field/choice/index.ts'
import { DateField } from '../../field/date/index.ts'
import { FallbackField } from '../../field/fallback/index.ts'
import { FlagsField } from '../../field/flags/index.ts'
import { ListField } from '../../field/list/index.ts'
import { LiteralField } from '../../field/literal/index.ts'
import { MapField } from '../../field/map/index.ts'
import { NestedField } from '../../field/nested/index.ts'
import { NumberField } from '../../field/number/index.ts'
import { OptionalField } from '../../field/optional/index.ts'
import { QuantizedField } from '../../field/quantized/index.ts'
import { SetField } from '../../field/set/index.ts'
import { TextField } from '../../field/text/index.ts'
import { TupleField } from '../../field/tuple/index.ts'
import { UuidField } from '../../field/uuid/index.ts'
import { Packet } from '../../packet/index.ts'
import type { SchemaType } from '../../schema/index.ts'
import { MessagePackWriter } from '../writer/index.ts'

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
 * Most bytes a packet's MessagePack body takes, or -1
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
 * Shared state while compiling a MessagePack bound function
 */
type BoundContext = {
  /**
   * Bound function parameter names
   */
  readonly parameters: string[]

  /**
   * Bound function parameter values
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
 * Shared state while compiling a MessagePack encoder function
 */
type EncodeContext = {
  /**
   * Encoder function parameter names
   */
  readonly parameters: string[]

  /**
   * Encoder function parameter values
   */
  readonly values: unknown[]

  /**
   * Inner helper declarations for nested schemas
   */
  readonly helpers: string[]

  /**
   * Write helper name by nested schema class
   */
  readonly helperNames: Map<unknown, string>

  /**
   * Counter for unique helper names
   */
  nextHelper: number

  /**
   * Counter for unique pre-encoded constant names
   */
  nextConst: number
}

/**
 * Shared state while compiling a MessagePack decoder function
 */
type DecodeContext = {
  /**
   * Decoder function parameter names
   */
  readonly parameters: string[]

  /**
   * Decoder function parameter values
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

  /**
   * Counter for unique pre-encoded constant names
   */
  nextConst: number
}

/**
 * Compiled direct MessagePack codec for supported schemas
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
   * Shared 8-byte scratch array for float and 64-bit conversions
   */
  private static readonly scratchBytes: Uint8Array = new Uint8Array(8)

  /**
   * DataView over the shared 8-byte scratch array
   */
  private static readonly scratchView: DataView = new DataView(
    MessagePackShape.scratchBytes.buffer,
  )

  /**
   * Largest small copy made with new Uint8Array and copyBytes
   */
  private static readonly smallCopy: number = 192

  /**
   * Deepest nested packet allowed
   */
  private static readonly deepest: number = 256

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
   * @param decoder direct byte decoder, or null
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
   * Compiles a direct MessagePack shape for supported schemas, or null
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
    if (total > 0xffff) return null

    const tagBytes = MessagePackShape.encodeKey(tag)
    const nameBytes = MessagePackShape.encodeKey(name)
    if (tagBytes === null || nameBytes === null) return null

    const keyBytes: Uint8Array[] = []
    for (const entry of fields) {
      const encoded = MessagePackShape.encodeKey(entry.name)
      if (encoded === null) return null

      keyBytes.push(encoded)
    }

    const mapHeader =
      total <= 15
        ? Uint8Array.of(0x80 | total)
        : Uint8Array.of(0xde, total >>> 8, total & 0xff)
    const headParts: Uint8Array[] = [mapHeader, tagBytes, nameBytes]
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
    if (length < 0x40) {
      const header = length < 0x20 ? 1 : 2
      const start = at + header
      let ascii = true
      for (let index = 0; index < length; index++) {
        const code = value.charCodeAt(index)
        if (code >= 0x80) {
          ascii = false
          break
        }

        target[start + index] = code
      }

      if (ascii) {
        if (header === 1) {
          target[at] = 0xa0 | length
        } else {
          target[at] = 0xd9
          target[at + 1] = length
        }

        return start + length
      }
    }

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
   * Most bytes a packet's MessagePack body can take, or -1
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

    const context: BoundContext = {
      parameters: [],
      values: [],
      helpers: [],
      helperNames: new Map<unknown, string>(),
      nextHelper: 0,
    }
    const steps: string[] = []
    const entries = type.schema.entries

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      const step = MessagePackShape.emitBoundValue(
        entry.field,
        valueName,
        String(index),
        'size',
        context,
      )
      if (step === null) return null

      fixed += step.fixed
      if (step.steps.length > 0) {
        steps.push(`const ${valueName} = packet[${Compiled.key(entry.name)}]`)
        steps.push(...step.steps)
      }
    }

    const preamble =
      context.helpers.length > 0
        ? [`let size = ${String(fixed)}`, 'let depth = 0', ...context.helpers]
        : [`let size = ${String(fixed)}`]
    return Compiled.build<Bound>(
      context.parameters,
      context.values,
      [
        'return function bound(packet) {',
        ...preamble,
        ...steps,
        'return size',
        '}',
      ].join('\n'),
    )
  }

  /**
   * Statements bounding one MessagePack field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name
   * @param context compilation state
   */
  private static emitBoundValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    context: BoundContext,
  ): { readonly fixed: number; readonly steps: string[] } | null {
    if (field instanceof NumberField) {
      const bytes =
        !field.whole || field.kind === 'varint' || field.kind === 'varuint'
          ? 9
          : 5
      return { fixed: bytes, steps: [] }
    }

    if (field instanceof BigIntField) return { fixed: 9, steps: [] }
    if (field instanceof QuantizedField) return { fixed: 9, steps: [] }
    if (field instanceof BooleanField) return { fixed: 1, steps: [] }
    if (field instanceof UuidField) return { fixed: 18, steps: [] }
    if (FlagsField.is(field)) return { fixed: field.width + 1, steps: [] }
    if (field instanceof DateField) return { fixed: 9, steps: [] }
    if (field instanceof LiteralField) {
      const encoded = new MessagePackWriter().write(field.value)
      return { fixed: encoded.length, steps: [] }
    }

    if (ChoiceField.is(field)) {
      let maxLength = 0
      for (const name of field.names) {
        const length = Buffer.byteLength(name)
        if (length > maxLength) maxLength = length
      }

      return { fixed: 5 + maxLength, steps: [] }
    }

    if (FallbackField.is(field)) {
      return MessagePackShape.emitBoundValue(
        field.inner,
        value,
        `${tag}_d`,
        sizeVar,
        context,
      )
    }

    if (field instanceof TextField) {
      return {
        fixed: 5,
        steps: [
          `if (typeof ${value} !== 'string') return -1`,
          `${sizeVar} += 3 * ${value}.length`,
        ],
      }
    }

    if (field instanceof BytesField) {
      return {
        fixed: 5,
        steps: [
          `if (!(${value} instanceof Uint8Array)) return -1`,
          `${sizeVar} += ${value}.length`,
        ],
      }
    }

    if (field instanceof OptionalField) {
      const inner = MessagePackShape.emitBoundValue(
        field.inner,
        value,
        `${tag}_o`,
        sizeVar,
        context,
      )
      if (inner === null) return null

      return {
        fixed: 0,
        steps: [
          `if (${value} === null) { ${sizeVar} += 1 } else {`,
          `${sizeVar} += ${String(inner.fixed)}`,
          ...inner.steps,
          '}',
        ],
      }
    }

    if (field instanceof ListField) {
      const itemVar = `li_${tag}`
      const inner = MessagePackShape.emitBoundValue(
        field.item,
        itemVar,
        `${tag}_l`,
        sizeVar,
        context,
      )
      if (inner === null) return null

      const loop =
        inner.steps.length === 0
          ? [`${sizeVar} += ${value}.length * ${String(inner.fixed)}`]
          : [
              `${sizeVar} += ${value}.length * ${String(inner.fixed)}`,
              `for (let bi_${tag} = 0; bi_${tag} < ${value}.length; bi_${tag}++) {`,
              `const ${itemVar} = ${value}[bi_${tag}]`,
              ...inner.steps,
              '}',
            ]
      return {
        fixed: 5,
        steps: [`if (!Array.isArray(${value})) return -1`, ...loop],
      }
    }

    if (field instanceof SetField) {
      const itemVar = `si_${tag}`
      const inner = MessagePackShape.emitBoundValue(
        field.item,
        itemVar,
        `${tag}_s`,
        sizeVar,
        context,
      )
      if (inner === null) return null

      const loop =
        inner.steps.length === 0
          ? [`${sizeVar} += ${value}.size * ${String(inner.fixed)}`]
          : [
              `${sizeVar} += ${value}.size * ${String(inner.fixed)}`,
              `for (const ${itemVar} of ${value}) {`,
              ...inner.steps,
              '}',
            ]
      return {
        fixed: 5,
        steps: [`if (!(${value} instanceof Set)) return -1`, ...loop],
      }
    }

    if (TupleField.is(field)) {
      let fixed = 5
      const steps: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) return -1`,
      ]
      for (let index = 0; index < field.items.length; index++) {
        const item = field.items[index]
        if (item === undefined) continue

        const itemVar = `ti_${tag}_${String(index)}`
        const inner = MessagePackShape.emitBoundValue(
          item,
          itemVar,
          `${tag}_t${String(index)}`,
          sizeVar,
          context,
        )
        if (inner === null) return null

        fixed += inner.fixed
        if (inner.steps.length > 0) {
          steps.push(
            `const ${itemVar} = ${value}[${String(index)}]`,
            ...inner.steps,
          )
        }
      }

      return { fixed, steps }
    }

    if (field instanceof MapField) {
      const keyVar = `mk_${tag}`
      const itemVar = `mv_${tag}`
      const keyStep = MessagePackShape.emitBoundValue(
        field.key,
        keyVar,
        `${tag}_mk`,
        sizeVar,
        context,
      )
      if (keyStep === null) return null

      const valStep = MessagePackShape.emitBoundValue(
        field.value,
        itemVar,
        `${tag}_mv`,
        sizeVar,
        context,
      )
      if (valStep === null) return null

      return {
        fixed: 5,
        steps: [
          `if (!(${value} instanceof Map)) return -1`,
          `for (const [${keyVar}, ${itemVar}] of ${value}) {`,
          `${sizeVar} += 5 + (typeof ${keyVar} === 'string' ? 3 * ${keyVar}.length : 24) + ${String(valStep.fixed)}`,
          ...valStep.steps,
          '}',
        ],
      }
    }

    if (field instanceof NestedField) {
      let helper = context.helperNames.get(field.type)
      if (helper === undefined) {
        const nestedSchema = field.type.schema
        if (nestedSchema.entries.length > 0xffff) return null

        const helperId = context.nextHelper++
        helper = `bn_${String(helperId)}`
        context.helperNames.set(field.type, helper)

        let nestedFixed = nestedSchema.entries.length <= 15 ? 1 : 3
        const nestedSteps: string[] = [
          "if (typeof packet !== 'object' || packet === null) return -1",
          `if (depth >= ${String(MessagePackShape.deepest)}) return -1`,
          'depth += 1',
        ]
        for (let index = 0; index < nestedSchema.entries.length; index++) {
          const entry = nestedSchema.entries[index]
          if (entry === undefined) continue

          const encodedKey = MessagePackShape.encodeKey(entry.name)
          if (encodedKey === null) return null

          nestedFixed += encodedKey.length
          const subVar = `nv_${String(helperId)}_${String(index)}`
          const step = MessagePackShape.emitBoundValue(
            entry.field,
            subVar,
            `n${String(helperId)}_${String(index)}`,
            'local',
            context,
          )
          if (step === null) return null

          nestedFixed += step.fixed
          if (step.steps.length > 0) {
            nestedSteps.push(
              `const ${subVar} = packet[${Compiled.key(entry.name)}]`,
              ...step.steps,
            )
          }
        }

        nestedSteps.splice(3, 0, `let local = ${String(nestedFixed)}`)
        nestedSteps.push('depth -= 1', 'return local')
        context.helpers.push(
          [`function ${helper}(packet) {`, ...nestedSteps, '}'].join('\n'),
        )
      }

      return {
        fixed: 0,
        steps: [
          `const nb_${tag} = ${helper}(${value})`,
          `if (nb_${tag} < 0) return -1`,
          `${sizeVar} += nb_${tag}`,
        ],
      }
    }

    return null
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
    const context: EncodeContext = {
      parameters: ['schema', 'Failure', 'Shape', 'Uuid', 'sb', 'sv'],
      values: [
        schema,
        EncoderError,
        MessagePackShape,
        UuidField,
        MessagePackShape.scratchBytes,
        MessagePackShape.scratchView,
      ],
      helpers: [],
      helperNames: new Map<unknown, string>(),
      nextHelper: 0,
      nextConst: 0,
    }
    const steps: string[] = [
      ...(schema.rules.length > 0
        ? [
            'const reason = schema.breach(packet)',
            'if (reason !== null) throw new Failure(reason)',
          ]
        : []),
      ...MessagePackShape.emitCopy(head, context),
    ]

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      const step = MessagePackShape.emitEncodeValue(
        entry.field,
        valueName,
        String(index),
        context,
      )
      if (step === null) return null

      if (index > 0) {
        const keyBuffer = keyBytes[index]
        if (keyBuffer === undefined) return null

        steps.push(...MessagePackShape.emitCopy(keyBuffer, context))
      }

      steps.push(`const ${valueName} = packet[${Compiled.key(entry.name)}]`)
      steps.push(step)
    }

    steps.push('return at - offset')

    const preamble =
      context.helpers.length > 0
        ? ['let at = offset', 'let depth = 0', ...context.helpers]
        : ['let at = offset']
    return Compiled.build<Encode>(
      context.parameters,
      context.values,
      [
        'return function write(packet, target, offset) {',
        ...preamble,
        ...steps,
        '}',
      ].join('\n'),
    )
  }

  /**
   * Statements validating and writing one MessagePack field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  private static emitEncodeValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: EncodeContext,
  ): string | null {
    const code = MessagePackShape.emitEncodeValueBody(
      field,
      value,
      tag,
      context,
    )
    if (code === null || field.rules.length === 0) return code

    const ruleParam = `rf_${tag}`
    context.parameters.push(ruleParam)
    context.values.push(field)
    return `${code}\nconst rr_${tag} = ${ruleParam}.breach(${value})\nif (rr_${tag} !== null) throw new Failure(rr_${tag})`
  }

  /**
   * Unwrapped encode statements for one MessagePack field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  private static emitEncodeValueBody(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: EncodeContext,
  ): string | null {
    const fieldName = `f_${tag}`
    const bindField = (): void => {
      context.parameters.push(fieldName)
      context.values.push(field)
    }

    if (field instanceof NumberField && !field.whole) {
      bindField()
      const min = String(field.min)
      const max = String(field.max)
      return [
        `if (typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
        'target[at++] = 0xcb',
        `sv.setFloat64(0, ${value}, false)`,
        'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
        'at += 8',
      ].join('\n')
    }

    if (field instanceof NumberField && field.whole) {
      bindField()
      const min = String(field.min)
      const max = String(field.max)
      const check =
        field.kind === 'uint32'
          ? `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
          : field.kind === 'varint' || field.kind === 'varuint'
            ? `typeof ${value} !== 'number' || !Number.isInteger(${value}) || ${value} < ${min} || ${value} > ${max}`
            : `typeof ${value} !== 'number' || (${value} | 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
      return [
        `if (${check}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
        MessagePackShape.emitInt(field, value),
      ].join('\n')
    }

    if (field instanceof QuantizedField) {
      bindField()
      return [
        `if (typeof ${value} !== 'number' || !Number.isFinite(${value})) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
        'target[at++] = 0xcb',
        `sv.setFloat64(0, ${fieldName}.quantize(${value}), false)`,
        'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
        'at += 8',
      ].join('\n')
    }

    if (field instanceof BigIntField) {
      bindField()
      const min = `${String(field.min)}n`
      const max = `${String(field.max)}n`
      return [
        `if (typeof ${value} !== 'bigint' || ${value} < ${min} || ${value} > ${max}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`,
        `if (${value} >= 0n) {`,
        'target[at++] = 0xcf',
        `sv.setBigUint64(0, ${value}, false)`,
        '} else {',
        'target[at++] = 0xd3',
        `sv.setBigInt64(0, ${value}, false)`,
        '}',
        'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
        'at += 8',
      ].join('\n')
    }

    if (field instanceof BooleanField) {
      bindField()
      return [
        `if (typeof ${value} !== 'boolean') throw new Failure(${fieldName}.refusal(${value}) ?? 'Boolean is invalid')`,
        `target[at++] = ${value} ? 0xc3 : 0xc2`,
      ].join('\n')
    }

    if (field instanceof UuidField) {
      return [
        'target[at] = 0xc4',
        'target[at + 1] = 0x10',
        `if (typeof ${value} !== 'string' || !Uuid.writeBytes(${value}, target, at + 2)) throw new Failure('UUID is invalid')`,
        'at += 18',
      ].join('\n')
    }

    if (FlagsField.is(field)) {
      bindField()
      const maskVar = `fm_${tag}`
      return [
        `const ${maskVar} = ${fieldName}.pack(${value})`,
        `if (${maskVar} < 0) throw new Failure('Flags are invalid')`,
        MessagePackShape.emitUint(maskVar, field.validMask),
      ].join('\n')
    }

    if (field instanceof DateField) {
      bindField()
      const msVar = `dm_${tag}`
      return [
        `if (!(${value} instanceof Date)) throw new Failure('Date is invalid')`,
        `const ${msVar} = ${value}.getTime()`,
        `if (!Number.isFinite(${msVar}) || ${msVar} < ${String(field.minMs)} || ${msVar} > ${String(field.maxMs)}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Date is out of range')`,
        MessagePackShape.emitWideInt(msVar),
      ].join('\n')
    }

    if (ChoiceField.is(field)) {
      bindField()
      return [
        `if (typeof ${value} !== 'string' || ${fieldName}.indexOf(${value}) < 0) throw new Failure('Choice is unknown')`,
        `at = Shape.writeString(target, at, ${value})`,
      ].join('\n')
    }

    if (field instanceof LiteralField) {
      const litVar = `lv_${String(context.nextConst++)}`
      const litBytes = new MessagePackWriter().write(field.value).slice()
      context.parameters.push(litVar)
      context.values.push(field.value)
      return [
        `if (${value} !== ${litVar}) throw new Failure('Value is unexpected')`,
        ...MessagePackShape.emitCopy(litBytes, context),
      ].join('\n')
    }

    if (FallbackField.is(field)) {
      return MessagePackShape.emitEncodeValue(
        field.inner,
        value,
        `${tag}_d`,
        context,
      )
    }

    if (field instanceof TextField) {
      bindField()
      const textChecks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) {
        textChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        textChecks.push(`${value}.length > ${String(field.max)}`)
      }

      const lines = [
        `if (${textChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Text is invalid')`,
      ]
      if (field.hasContentCheck) {
        lines.push(
          `const tc_${tag} = ${fieldName}.checkContent(${value})`,
          `if (tc_${tag} !== null) throw new Failure(tc_${tag})`,
        )
      }

      lines.push(`at = Shape.writeString(target, at, ${value})`)
      return lines.join('\n')
    }

    if (field instanceof BytesField) {
      bindField()
      const byteChecks = [`!(${value} instanceof Uint8Array)`]
      if (field.min > 0) {
        byteChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        byteChecks.push(`${value}.length > ${String(field.max)}`)
      }

      return [
        `if (${byteChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Bytes are invalid')`,
        `at = Shape.writeBytes(target, at, ${value})`,
      ].join('\n')
    }

    if (field instanceof OptionalField) {
      const inner = MessagePackShape.emitEncodeValue(
        field.inner,
        value,
        `${tag}_o`,
        context,
      )
      if (inner === null) return null

      return `if (${value} === null) { target[at++] = 0xc0 } else {\n${inner}\n}`
    }

    if (field instanceof ListField) {
      const itemVar = `li_${tag}`
      const inner = MessagePackShape.emitEncodeValue(
        field.item,
        itemVar,
        `${tag}_l`,
        context,
      )
      if (inner === null) return null

      bindField()
      const listChecks = [`!Array.isArray(${value})`]
      if (field.min > 0) {
        listChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        listChecks.push(`${value}.length > ${String(field.max)}`)
      }

      return [
        `if (${listChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'List is invalid')`,
        `const ll_${tag} = ${value}.length`,
        `if (ll_${tag} < 0x10) { target[at++] = 0x90 | ll_${tag} }`,
        `else if (ll_${tag} < 0x10000) { target[at++] = 0xdc; target[at++] = ll_${tag} >>> 8; target[at++] = ll_${tag} }`,
        `else { target[at++] = 0xdd; target[at++] = ll_${tag} >>> 24; target[at++] = ll_${tag} >>> 16; target[at++] = ll_${tag} >>> 8; target[at++] = ll_${tag} }`,
        `for (let idx_${tag} = 0; idx_${tag} < ll_${tag}; idx_${tag}++) {`,
        `const ${itemVar} = ${value}[idx_${tag}]`,
        inner,
        '}',
      ].join('\n')
    }

    if (field instanceof SetField) {
      const itemVar = `si_${tag}`
      const inner = MessagePackShape.emitEncodeValue(
        field.item,
        itemVar,
        `${tag}_s`,
        context,
      )
      if (inner === null) return null

      bindField()
      const setChecks = [`!(${value} instanceof Set)`]
      if (field.min > 0) setChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        setChecks.push(`${value}.size > ${String(field.max)}`)
      }

      return [
        `if (${setChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Set is invalid')`,
        `const sl_${tag} = ${value}.size`,
        `if (sl_${tag} < 0x10) { target[at++] = 0x90 | sl_${tag} }`,
        `else if (sl_${tag} < 0x10000) { target[at++] = 0xdc; target[at++] = sl_${tag} >>> 8; target[at++] = sl_${tag} }`,
        `else { target[at++] = 0xdd; target[at++] = sl_${tag} >>> 24; target[at++] = sl_${tag} >>> 16; target[at++] = sl_${tag} >>> 8; target[at++] = sl_${tag} }`,
        `for (const ${itemVar} of ${value}) {`,
        inner,
        '}',
      ].join('\n')
    }

    if (TupleField.is(field)) {
      const length = field.items.length
      const lines: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(length)}) throw new Failure('Tuple is invalid')`,
        ...(length < 0x10
          ? [`target[at++] = ${String(0x90 | length)}`]
          : [
              'target[at++] = 0xdc',
              `target[at++] = ${String((length >>> 8) & 0xff)}`,
              `target[at++] = ${String(length & 0xff)}`,
            ]),
      ]
      for (let index = 0; index < length; index++) {
        const item = field.items[index]
        if (item === undefined) continue

        const itemVar = `ti_${tag}_${String(index)}`
        const inner = MessagePackShape.emitEncodeValue(
          item,
          itemVar,
          `${tag}_t${String(index)}`,
          context,
        )
        if (inner === null) return null

        lines.push(`const ${itemVar} = ${value}[${String(index)}]`, inner)
      }

      return lines.join('\n')
    }

    if (field instanceof MapField) {
      const keyVar = `mk_${tag}`
      const itemVar = `mv_${tag}`
      const keyCheck = MessagePackShape.emitCheckMapKey(
        field.key,
        keyVar,
        `${tag}_mk`,
        context,
      )
      if (keyCheck === null) return null

      const valStep = MessagePackShape.emitEncodeValue(
        field.value,
        itemVar,
        `${tag}_mv`,
        context,
      )
      if (valStep === null) return null

      bindField()
      const mapChecks = [`!(${value} instanceof Map)`]
      if (field.min > 0) mapChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        mapChecks.push(`${value}.size > ${String(field.max)}`)
      }

      const keyWrite =
        field.key instanceof UuidField
          ? `at = Shape.writeString(target, at, Uuid.normalise(${keyVar}))`
          : `at = Shape.writeString(target, at, typeof ${keyVar} === 'string' ? ${keyVar} : String(${keyVar}))`
      return [
        `if (${mapChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Map is invalid')`,
        `const ml_${tag} = ${value}.size`,
        `if (ml_${tag} < 0x10) { target[at++] = 0x80 | ml_${tag} }`,
        `else if (ml_${tag} < 0x10000) { target[at++] = 0xde; target[at++] = ml_${tag} >>> 8; target[at++] = ml_${tag} }`,
        `else { target[at++] = 0xdf; target[at++] = ml_${tag} >>> 24; target[at++] = ml_${tag} >>> 16; target[at++] = ml_${tag} >>> 8; target[at++] = ml_${tag} }`,
        `for (const [${keyVar}, ${itemVar}] of ${value}) {`,
        `if (${keyVar} === '__proto__') throw new Failure('Key is invalid')`,
        keyCheck,
        keyWrite,
        valStep,
        '}',
      ].join('\n')
    }

    if (field instanceof NestedField) {
      let helper = context.helperNames.get(field.type)
      if (helper === undefined) {
        const nestedSchema = field.type.schema
        const count = nestedSchema.entries.length
        if (count > 0xffff) return null

        const helperId = context.nextHelper++
        helper = `wn_${String(helperId)}`
        context.helperNames.set(field.type, helper)

        const nestedSteps: string[] = [
          "if (typeof packet !== 'object' || packet === null) throw new Failure('Packet is invalid')",
          `if (depth >= ${String(MessagePackShape.deepest)}) throw new Failure('Value is too deep')`,
          'depth += 1',
        ]
        if (nestedSchema.rules.length > 0) {
          const schemaParam = `ns_${String(helperId)}`
          context.parameters.push(schemaParam)
          context.values.push(nestedSchema)
          nestedSteps.push(
            `const nr = ${schemaParam}.breach(packet)`,
            'if (nr !== null) throw new Failure(nr)',
          )
        }

        if (count <= 15) {
          nestedSteps.push(`target[at++] = ${String(0x80 | count)}`)
        } else {
          nestedSteps.push(
            'target[at++] = 0xde',
            `target[at++] = ${String((count >>> 8) & 0xff)}`,
            `target[at++] = ${String(count & 0xff)}`,
          )
        }

        for (let index = 0; index < count; index++) {
          const entry = nestedSchema.entries[index]
          if (entry === undefined) continue

          const encodedKey = MessagePackShape.encodeKey(entry.name)
          if (encodedKey === null) return null

          const subKey = Compiled.key(entry.name)
          const subVar = `nv_${String(helperId)}_${String(index)}`
          const step = MessagePackShape.emitEncodeValue(
            entry.field,
            subVar,
            `n${String(helperId)}_${String(index)}`,
            context,
          )
          if (step === null) return null

          nestedSteps.push(
            `const ${subVar} = packet[${subKey}]`,
            ...MessagePackShape.emitCopy(encodedKey, context),
            step,
          )
        }

        nestedSteps.push('depth -= 1')
        context.helpers.push(
          [`function ${helper}(packet) {`, ...nestedSteps, '}'].join('\n'),
        )
      }

      return `${helper}(${value})`
    }

    return null
  }

  /**
   * Statements validating a MessagePack map key before stringifying it, or null
   * @param field key field
   * @param value local variable holding the key
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  private static emitCheckMapKey(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: EncodeContext,
  ): string | null {
    const code = MessagePackShape.emitCheckMapKeyBody(
      field,
      value,
      tag,
      context,
    )
    if (code === null || field.rules.length === 0) return code

    const ruleParam = `rkf_${tag}`
    context.parameters.push(ruleParam)
    context.values.push(field)
    return `${code}\nconst rkr_${tag} = ${ruleParam}.breach(${value})\nif (rkr_${tag} !== null) throw new Failure(rkr_${tag})`
  }

  /**
   * Unwrapped validation statements for a MessagePack map key, or null
   * @param field key field
   * @param value local variable holding the key
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  private static emitCheckMapKeyBody(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: EncodeContext,
  ): string | null {
    const fieldName = `f_${tag}`
    const bindField = (): void => {
      context.parameters.push(fieldName)
      context.values.push(field)
    }

    if (field instanceof NumberField && !field.whole) {
      bindField()
      return `if (typeof ${value} !== 'number' || !Number.isFinite(${value}) || ${value} < ${String(field.min)} || ${value} > ${String(field.max)}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`
    }

    if (field instanceof NumberField && field.whole) {
      bindField()
      const min = String(field.min)
      const max = String(field.max)
      const check =
        field.kind === 'uint32'
          ? `typeof ${value} !== 'number' || (${value} >>> 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
          : field.kind === 'varint' || field.kind === 'varuint'
            ? `typeof ${value} !== 'number' || !Number.isInteger(${value}) || ${value} < ${min} || ${value} > ${max}`
            : `typeof ${value} !== 'number' || (${value} | 0) !== ${value} || ${value} < ${min} || ${value} > ${max}`
      return `if (${check}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Number is invalid')`
    }

    if (ChoiceField.is(field)) {
      bindField()
      return `if (typeof ${value} !== 'string' || ${fieldName}.indexOf(${value}) < 0) throw new Failure('Choice is unknown')`
    }

    if (field instanceof LiteralField) {
      const litVar = `lv_${String(context.nextConst++)}`
      context.parameters.push(litVar)
      context.values.push(field.value)
      return `if (${value} !== ${litVar}) throw new Failure('Value is unexpected')`
    }

    if (field instanceof UuidField) {
      return `if (typeof ${value} !== 'string' || !Uuid.isValid(${value})) throw new Failure('UUID is invalid')`
    }

    if (field instanceof TextField) {
      bindField()
      const textChecks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) {
        textChecks.push(`${value}.length < ${String(field.min)}`)
      }

      if (field.max !== null) {
        textChecks.push(`${value}.length > ${String(field.max)}`)
      }

      const lines = [
        `if (${textChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Text is invalid')`,
      ]
      if (field.hasContentCheck) {
        lines.push(
          `const tc_${tag} = ${fieldName}.checkContent(${value})`,
          `if (tc_${tag} !== null) throw new Failure(tc_${tag})`,
        )
      }

      return lines.join('\n')
    }

    return null
  }

  /**
   * Compiles a direct decoder for fields in schema order, or null
   * @param keyBytes pre-encoded key bytes per field
   * @param type the packet class
   */
  private static compileDecode<P>(
    keyBytes: readonly Uint8Array[],
    type: SchemaType<P>,
  ): Decode<P> | null {
    const schema = type.schema
    const entries = schema.entries
    const maker = Packet.maker<P>(type)
    const context: DecodeContext = {
      parameters: ['type', 'utf8Slice', 'Shape', 'Uuid', 'sb', 'sv'],
      values: [
        type,
        MessagePackShape.utf8Slice,
        MessagePackShape,
        UuidField,
        MessagePackShape.scratchBytes,
        MessagePackShape.scratchView,
      ],
      helpers: [],
      helperNames: new Map<unknown, string>(),
      nextHelper: 0,
      nextConst: 0,
    }
    if (maker !== null) {
      context.parameters.push('make')
      context.values.push(maker)
    }

    if (schema.rules.length > 0) {
      context.parameters.push('schema')
      context.values.push(schema)
    }

    const steps: string[] = []
    const fields: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      const key = keyBytes[index]
      if (entry === undefined || key === undefined) return null

      const valueName = `v${String(index)}`
      const step = MessagePackShape.emitDecodeValue(
        entry.field,
        valueName,
        String(index),
        context,
      )
      if (step === null) return null

      steps.push(MessagePackShape.emitKeyMatch(key), `let ${valueName}`, step)
      fields.push(`${Compiled.key(entry.name)}: ${valueName}`)
      args.push(valueName)
    }

    steps.push('if (at !== end) return null')
    const build =
      maker === null
        ? `type.from({ ${fields.join(', ')} })`
        : `new make(${args.join(', ')})`
    if (schema.rules.length > 0) {
      steps.push(
        `const packet = ${build}`,
        'if (schema.breach(packet) !== null) return null',
        'return packet',
      )
    } else {
      steps.push(`return ${build}`)
    }

    const preamble = ['let at = start', 'let depth = 1', ...context.helpers]
    return Compiled.build<Decode<P>>(
      context.parameters,
      context.values,
      [
        'return function read(bytes, start, end) {',
        ...preamble,
        ...steps,
        '}',
      ].join('\n'),
    )
  }

  /**
   * Statements decoding one MessagePack field value into an existing variable, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  private static emitDecodeValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DecodeContext,
  ): string | null {
    const code = MessagePackShape.emitDecodeValueBody(
      field,
      value,
      tag,
      context,
    )
    if (code === null || field.rules.length === 0) return code

    const ruleParam = `rf_${tag}`
    context.parameters.push(ruleParam)
    context.values.push(field)
    return `${code}\nif (${ruleParam}.breach(${value}) !== null) return null`
  }

  /**
   * Unwrapped decode statements for one MessagePack field value, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  private static emitDecodeValueBody(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    context: DecodeContext,
  ): string | null {
    if (field instanceof NumberField && !field.whole) {
      const min = String(field.min)
      const max = String(field.max)
      const headVar = `fh_${tag}`
      return [
        'if (at >= end) return null',
        `const ${headVar} = bytes[at++]`,
        `if (${headVar} < 0x80) ${value} = ${headVar}`,
        `else if (${headVar} >= 0xe0) ${value} = ${headVar} - 0x100`,
        `else if (${headVar} === 0xca) {`,
        'if (at + 4 > end) return null',
        'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]',
        `${value} = sv.getFloat32(0, false)`,
        'at += 4',
        `} else if (${headVar} === 0xcb) {`,
        'if (at + 8 > end) return null',
        'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]',
        `${value} = sv.getFloat64(0, false)`,
        'at += 8',
        `} else if (${headVar} === 0xcc) { if (at >= end) return null; ${value} = bytes[at++] }`,
        `else if (${headVar} === 0xcd) { if (at + 2 > end) return null; ${value} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (${headVar} === 0xce) { if (at + 4 > end) return null; ${value} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
        `else if (${headVar} === 0xd0) { if (at >= end) return null; ${value} = (bytes[at++] << 24) >> 24 }`,
        `else if (${headVar} === 0xd1) { if (at + 2 > end) return null; ${value} = (((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16; at += 2 }`,
        `else if (${headVar} === 0xd2) { if (at + 4 > end) return null; ${value} = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]; at += 4 }`,
        'else return null',
        `if (!Number.isFinite(${value}) || ${value} < ${min} || ${value} > ${max}) return null`,
      ].join('\n')
    }

    if (field instanceof NumberField && field.whole) {
      return MessagePackShape.emitReadInt(field, value, tag)
    }

    if (field instanceof QuantizedField) {
      const quantParam = `qf_${String(context.nextConst++)}`
      context.parameters.push(quantParam)
      context.values.push(field)
      const headVar = `fh_${tag}`
      return [
        'if (at >= end) return null',
        `const ${headVar} = bytes[at++]`,
        `if (${headVar} < 0x80) ${value} = ${headVar}`,
        `else if (${headVar} >= 0xe0) ${value} = ${headVar} - 0x100`,
        `else if (${headVar} === 0xca) {`,
        'if (at + 4 > end) return null',
        'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]',
        `${value} = sv.getFloat32(0, false)`,
        'at += 4',
        `} else if (${headVar} === 0xcb) {`,
        'if (at + 8 > end) return null',
        'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]',
        `${value} = sv.getFloat64(0, false)`,
        'at += 8',
        `} else if (${headVar} === 0xcc) { if (at >= end) return null; ${value} = bytes[at++] }`,
        `else if (${headVar} === 0xcd) { if (at + 2 > end) return null; ${value} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (${headVar} === 0xce) { if (at + 4 > end) return null; ${value} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
        `else if (${headVar} === 0xd0) { if (at >= end) return null; ${value} = (bytes[at++] << 24) >> 24 }`,
        `else if (${headVar} === 0xd1) { if (at + 2 > end) return null; ${value} = (((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16; at += 2 }`,
        `else if (${headVar} === 0xd2) { if (at + 4 > end) return null; ${value} = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]; at += 4 }`,
        'else return null',
        `if (!Number.isFinite(${value})) return null`,
        `${value} = ${quantParam}.quantize(${value})`,
      ].join('\n')
    }

    if (field instanceof BigIntField) {
      const min = `${String(field.min)}n`
      const max = `${String(field.max)}n`
      const headVar = `qh_${tag}`
      return [
        'if (at >= end) return null',
        `const ${headVar} = bytes[at++]`,
        `if (${headVar} < 0x80) ${value} = BigInt(${headVar})`,
        `else if (${headVar} >= 0xe0) ${value} = BigInt(${headVar} - 0x100)`,
        `else if (${headVar} === 0xcf) {`,
        'if (at + 8 > end) return null',
        'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]',
        `${value} = sv.getBigUint64(0, false)`,
        'at += 8',
        `} else if (${headVar} === 0xd3) {`,
        'if (at + 8 > end) return null',
        'sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]',
        `${value} = sv.getBigInt64(0, false)`,
        'at += 8',
        `} else if (${headVar} === 0xcc) { if (at >= end) return null; ${value} = BigInt(bytes[at++]) }`,
        `else if (${headVar} === 0xcd) { if (at + 2 > end) return null; ${value} = BigInt((bytes[at] << 8) | bytes[at + 1]); at += 2 }`,
        `else if (${headVar} === 0xce) { if (at + 4 > end) return null; ${value} = BigInt(((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0); at += 4 }`,
        `else if (${headVar} === 0xd0) { if (at >= end) return null; ${value} = BigInt((bytes[at++] << 24) >> 24) }`,
        `else if (${headVar} === 0xd1) { if (at + 2 > end) return null; ${value} = BigInt((((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16); at += 2 }`,
        `else if (${headVar} === 0xd2) { if (at + 4 > end) return null; ${value} = BigInt((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]); at += 4 }`,
        'else return null',
        `if (${value} < ${min} || ${value} > ${max}) return null`,
      ].join('\n')
    }

    if (field instanceof BooleanField) {
      return [
        'if (at >= end) return null',
        `const b_${tag} = bytes[at++]`,
        `if (b_${tag} !== 0xc2 && b_${tag} !== 0xc3) return null`,
        `${value} = b_${tag} === 0xc3`,
      ].join('\n')
    }

    if (field instanceof UuidField) {
      const headVar = `uh_${tag}`
      const lenVar = `ul_${tag}`
      return [
        'if (at >= end) return null',
        `const ${headVar} = bytes[at++]`,
        `let ${lenVar}`,
        `if (${headVar} === 0xc4) { if (at >= end) return null; ${lenVar} = bytes[at++] }`,
        `else if (${headVar} === 0xc5) { if (at + 2 > end) return null; ${lenVar} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (${headVar} === 0xc6) { if (at + 4 > end) return null; ${lenVar} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
        'else return null',
        `if (${lenVar} !== 16 || at + 16 > end) return null`,
        `${value} = Uuid.readBytes(bytes, at)`,
        'at += 16',
      ].join('\n')
    }

    if (FlagsField.is(field)) {
      const flagParam = `ff_${String(context.nextConst++)}`
      context.parameters.push(flagParam)
      context.values.push(field)
      const headVar = `fh_${tag}`
      const maskVar = `fm_${tag}`
      return [
        'if (at >= end) return null',
        `const ${headVar} = bytes[at++]`,
        `let ${maskVar}`,
        `if (${headVar} < 0x80) ${maskVar} = ${headVar}`,
        `else if (${headVar} === 0xcc) { if (at >= end) return null; ${maskVar} = bytes[at++] }`,
        `else if (${headVar} === 0xcd) { if (at + 2 > end) return null; ${maskVar} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (${headVar} === 0xce) { if (at + 4 > end) return null; ${maskVar} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
        'else return null',
        `if (!${flagParam}.acceptsMask(${maskVar})) return null`,
        `${value} = ${flagParam}.unpack(${maskVar})`,
      ].join('\n')
    }

    if (field instanceof DateField) {
      const msVar = `dm_${tag}`
      return [
        `let ${msVar}`,
        MessagePackShape.emitReadWideInt(msVar, tag, field.minMs, field.maxMs),
        `${value} = new Date(${msVar})`,
      ].join('\n')
    }

    if (ChoiceField.is(field)) {
      const choiceParam = `ch_${String(context.nextConst++)}`
      context.parameters.push(choiceParam)
      context.values.push(field)
      return [
        MessagePackShape.emitReadRawString(value, tag),
        `if (${choiceParam}.indexOf(${value}) < 0) return null`,
      ].join('\n')
    }

    if (field instanceof LiteralField) {
      const litVar = `lv_${String(context.nextConst++)}`
      const litBytes = new MessagePackWriter().write(field.value).slice()
      context.parameters.push(litVar)
      context.values.push(field.value)
      return [
        MessagePackShape.emitKeyMatch(litBytes),
        `${value} = ${litVar}`,
      ].join('\n')
    }

    if (FallbackField.is(field)) {
      return MessagePackShape.emitDecodeValue(
        field.inner,
        value,
        `${tag}_d`,
        context,
      )
    }

    if (field instanceof TextField) {
      return MessagePackShape.emitReadString(field, value, tag, context)
    }

    if (field instanceof BytesField) {
      return MessagePackShape.emitReadBytes(field, value, tag)
    }

    if (field instanceof OptionalField) {
      const inner = MessagePackShape.emitDecodeValue(
        field.inner,
        value,
        `${tag}_o`,
        context,
      )
      if (inner === null) return null

      return [
        'if (at >= end) return null',
        `if (bytes[at] === 0xc0) { ${value} = null; at += 1 } else {`,
        inner,
        '}',
      ].join('\n')
    }

    if (field instanceof ListField) {
      const itemVar = `li_${tag}`
      const inner = MessagePackShape.emitDecodeValue(
        field.item,
        itemVar,
        `${tag}_l`,
        context,
      )
      if (inner === null) return null

      const lines = [
        `if (depth >= ${String(MessagePackShape.deepest)}) return null`,
        'if (at >= end) return null',
        `const lh_${tag} = bytes[at++]`,
        `let lc_${tag}`,
        `if ((lh_${tag} & 0xf0) === 0x90) lc_${tag} = lh_${tag} & 0x0f`,
        `else if (lh_${tag} === 0xdc) { if (at + 2 > end) return null; lc_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (lh_${tag} === 0xdd) { if (at + 4 > end) return null; lc_${tag} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
        'else return null',
      ]
      if (field.min > 0) {
        lines.push(`if (lc_${tag} < ${String(field.min)}) return null`)
      }

      if (field.max !== null) {
        lines.push(`if (lc_${tag} > ${String(field.max)}) return null`)
      }

      lines.push(
        `if (lc_${tag} > end - at) return null`,
        `${value} = new Array(lc_${tag})`,
        'depth += 1',
        `for (let idx_${tag} = 0; idx_${tag} < lc_${tag}; idx_${tag}++) {`,
        `let ${itemVar}`,
        inner,
        `${value}[idx_${tag}] = ${itemVar}`,
        '}',
        'depth -= 1',
      )
      return lines.join('\n')
    }

    if (field instanceof SetField) {
      const itemVar = `si_${tag}`
      const inner = MessagePackShape.emitDecodeValue(
        field.item,
        itemVar,
        `${tag}_s`,
        context,
      )
      if (inner === null) return null

      const lines = [
        `if (depth >= ${String(MessagePackShape.deepest)}) return null`,
        'if (at >= end) return null',
        `const ah_${tag} = bytes[at++]`,
        `let ec_${tag}`,
        `if ((ah_${tag} & 0xf0) === 0x90) ec_${tag} = ah_${tag} & 0x0f`,
        `else if (ah_${tag} === 0xdc) { if (at + 2 > end) return null; ec_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (ah_${tag} === 0xdd) { if (at + 4 > end) return null; ec_${tag} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
        'else return null',
      ]
      if (field.min > 0) {
        lines.push(`if (ec_${tag} < ${String(field.min)}) return null`)
      }

      if (field.max !== null) {
        lines.push(`if (ec_${tag} > ${String(field.max)}) return null`)
      }

      lines.push(
        `if (ec_${tag} > end - at) return null`,
        `${value} = new Set()`,
        'depth += 1',
        `for (let idx_${tag} = 0; idx_${tag} < ec_${tag}; idx_${tag}++) {`,
        `let ${itemVar}`,
        inner,
        `if (${value}.has(${itemVar})) return null`,
        `${value}.add(${itemVar})`,
        '}',
        'depth -= 1',
      )
      return lines.join('\n')
    }

    if (TupleField.is(field)) {
      const length = field.items.length
      const lines = [
        `if (depth >= ${String(MessagePackShape.deepest)}) return null`,
        'if (at >= end) return null',
        `const th_${tag} = bytes[at++]`,
        `let tc_${tag}`,
        `if ((th_${tag} & 0xf0) === 0x90) tc_${tag} = th_${tag} & 0x0f`,
        `else if (th_${tag} === 0xdc) { if (at + 2 > end) return null; tc_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        'else return null',
        `if (tc_${tag} !== ${String(length)}) return null`,
        'depth += 1',
      ]
      const itemVars: string[] = []
      for (let index = 0; index < length; index++) {
        const item = field.items[index]
        if (item === undefined) continue

        const itemVar = `ti_${tag}_${String(index)}`
        const inner = MessagePackShape.emitDecodeValue(
          item,
          itemVar,
          `${tag}_t${String(index)}`,
          context,
        )
        if (inner === null) return null

        lines.push(`let ${itemVar}`, inner)
        itemVars.push(itemVar)
      }

      lines.push('depth -= 1', `${value} = [${itemVars.join(', ')}]`)
      return lines.join('\n')
    }

    if (field instanceof MapField) {
      if (
        !(field.key instanceof TextField) &&
        !ChoiceField.is(field.key) &&
        !(field.key instanceof UuidField)
      ) {
        return null
      }

      const keyVar = `mk_${tag}`
      const itemVar = `mv_${tag}`
      let keyStep: string | null
      if (field.key instanceof UuidField) {
        const keyLines = [
          MessagePackShape.emitReadRawString(keyVar, `${tag}_mk`),
          `if (!Uuid.isValid(${keyVar})) return null`,
          `${keyVar} = Uuid.normalise(${keyVar})`,
        ]
        if (field.key.rules.length > 0) {
          const keyRule = `rkf_${tag}`
          context.parameters.push(keyRule)
          context.values.push(field.key)
          keyLines.push(
            `if (${keyRule}.breach(${keyVar}) !== null) return null`,
          )
        }

        keyStep = keyLines.join('\n')
      } else {
        keyStep = MessagePackShape.emitDecodeValue(
          field.key,
          keyVar,
          `${tag}_mk`,
          context,
        )
      }
      if (keyStep === null) return null

      const valStep = MessagePackShape.emitDecodeValue(
        field.value,
        itemVar,
        `${tag}_mv`,
        context,
      )
      if (valStep === null) return null

      const lines = [
        `if (depth >= ${String(MessagePackShape.deepest)}) return null`,
        'if (at >= end) return null',
        `const mh_${tag} = bytes[at++]`,
        `let mc_${tag}`,
        `if ((mh_${tag} & 0xf0) === 0x80) mc_${tag} = mh_${tag} & 0x0f`,
        `else if (mh_${tag} === 0xde) { if (at + 2 > end) return null; mc_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (mh_${tag} === 0xdf) { if (at + 4 > end) return null; mc_${tag} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
        'else return null',
      ]
      if (field.min > 0) {
        lines.push(`if (mc_${tag} < ${String(field.min)}) return null`)
      }

      if (field.max !== null) {
        lines.push(`if (mc_${tag} > ${String(field.max)}) return null`)
      }

      lines.push(
        `if (2 * mc_${tag} > end - at) return null`,
        `${value} = new Map()`,
        'depth += 1',
        `for (let idx_${tag} = 0; idx_${tag} < mc_${tag}; idx_${tag}++) {`,
        `let ${keyVar}`,
        keyStep,
        `if (${keyVar} === '__proto__' || ${value}.has(${keyVar})) return null`,
        `let ${itemVar}`,
        valStep,
        `${value}.set(${keyVar}, ${itemVar})`,
        '}',
        'depth -= 1',
      )
      return lines.join('\n')
    }

    if (field instanceof NestedField) {
      let helper = context.helperNames.get(field.type)
      if (helper === undefined) {
        const nestedSchema = field.type.schema
        if (nestedSchema.entries.length > 0xffff) return null

        const helperId = context.nextHelper++
        helper = `rn_${String(helperId)}`
        context.helperNames.set(field.type, helper)

        const nestedMaker = Packet.maker<unknown>(field.type)
        const typeParam = `nt_${String(helperId)}`
        const makerParam = `nm_${String(helperId)}`
        const schemaParam = `ns_${String(helperId)}`
        context.parameters.push(typeParam)
        context.values.push(field.type)
        if (nestedMaker !== null) {
          context.parameters.push(makerParam)
          context.values.push(nestedMaker)
        }

        if (nestedSchema.rules.length > 0) {
          context.parameters.push(schemaParam)
          context.values.push(nestedSchema)
        }

        const count = nestedSchema.entries.length
        const headerCheck =
          count <= 15
            ? `if (at >= end || bytes[at] !== ${String(0x80 | count)}) return null\nat += 1`
            : `if (at + 3 > end || bytes[at] !== 0xde || bytes[at + 1] !== ${String((count >>> 8) & 0xff)} || bytes[at + 2] !== ${String(count & 0xff)}) return null\nat += 3`
        const nestedSteps: string[] = [
          `if (depth >= ${String(MessagePackShape.deepest)}) return null`,
          headerCheck,
          'depth += 1',
        ]
        const nestedFields: string[] = []
        const nestedArgs: string[] = []
        for (let index = 0; index < count; index++) {
          const entry = nestedSchema.entries[index]
          if (entry === undefined) continue

          const encodedKey = MessagePackShape.encodeKey(entry.name)
          if (encodedKey === null) return null

          const fieldVar = `nv_${String(helperId)}_${String(index)}`
          const step = MessagePackShape.emitDecodeValue(
            entry.field,
            fieldVar,
            `n${String(helperId)}_${String(index)}`,
            context,
          )
          if (step === null) return null

          nestedSteps.push(
            MessagePackShape.emitKeyMatch(encodedKey),
            `let ${fieldVar}`,
            step,
          )
          nestedFields.push(`${Compiled.key(entry.name)}: ${fieldVar}`)
          nestedArgs.push(fieldVar)
        }

        const build =
          nestedMaker === null
            ? `${typeParam}.from({ ${nestedFields.join(', ')} })`
            : `new ${makerParam}(${nestedArgs.join(', ')})`
        if (nestedSchema.rules.length > 0) {
          nestedSteps.push(
            'depth -= 1',
            `const nested = ${build}`,
            `if (${schemaParam}.breach(nested) !== null) return null`,
            'return nested',
          )
        } else {
          nestedSteps.push('depth -= 1', `return ${build}`)
        }
        context.helpers.push(
          [`function ${helper}() {`, ...nestedSteps, '}'].join('\n'),
        )
      }

      return `${value} = ${helper}()\nif (${value} === null) return null`
    }

    return null
  }

  /**
   * Statements writing constant bytes into target at at, inlining short runs
   * @param bytes constant byte sequence
   * @param context compilation state
   */
  private static emitCopy(bytes: Uint8Array, context: EncodeContext): string[] {
    const length = bytes.length
    if (length === 0) return []

    if (length > 24) {
      const name = `c${String(context.nextConst++)}`
      context.parameters.push(name)
      context.values.push(bytes)
      return [`target.set(${name}, at)`, `at += ${String(length)}`]
    }

    const lines: string[] = []
    for (let index = 0; index < length; index++) {
      lines.push(`target[at + ${String(index)}] = ${String(bytes[index] ?? 0)}`)
    }

    lines.push(`at += ${String(length)}`)
    return lines
  }

  /**
   * Statements writing a validated integer in smallest MessagePack form
   * @param field the number field
   * @param value local variable holding the integer
   */
  private static emitInt(field: NumberField, value: string): string {
    if (field.kind === 'varint' || field.kind === 'varuint') {
      return MessagePackShape.emitWideInt(value)
    }

    if (field.min >= 0) return MessagePackShape.emitUint(value, field.max)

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
      '}',
    ].join('\n')
  }

  /**
   * Statements writing a validated unsigned 32-bit integer in smallest MessagePack form
   * @param value local variable holding the unsigned integer
   * @param max upper bound on the value
   */
  private static emitUint(value: string, max: number): string {
    if (max < 0x80) return `target[at++] = ${value}`
    if (max < 0x100) {
      return [
        `if (${value} < 0x80) target[at++] = ${value}`,
        `else { target[at++] = 0xcc; target[at++] = ${value} }`,
      ].join('\n')
    }

    if (max < 0x10000) {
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

  /**
   * Statements writing a safe JS integer as 32-bit MessagePack int or float64
   * @param value local variable holding the integer
   */
  private static emitWideInt(value: string): string {
    return [
      `if (${value} < -0x80000000 || ${value} > 0xffffffff) {`,
      'target[at++] = 0xcb',
      `sv.setFloat64(0, ${value}, false)`,
      'target[at] = sb[0]; target[at + 1] = sb[1]; target[at + 2] = sb[2]; target[at + 3] = sb[3]; target[at + 4] = sb[4]; target[at + 5] = sb[5]; target[at + 6] = sb[6]; target[at + 7] = sb[7]',
      'at += 8',
      `} else if (${value} >= 0) {`,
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
      '}',
    ].join('\n')
  }

  /**
   * Statements checking the next bytes match a pre-encoded byte sequence
   * @param key pre-encoded bytes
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
   * Statements decoding any MessagePack integer into an existing variable
   * @param field the number field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitReadInt(
    field: NumberField,
    value: string,
    tag: string,
  ): string {
    const head = `ih_${tag}`
    const min = String(field.min)
    const max = String(field.max)
    const lines = [
      'if (at >= end) return null',
      `const ${head} = bytes[at++]`,
      `if (${head} < 0x80) ${value} = ${head}`,
      `else if (${head} === 0xcc) { if (at >= end) return null; ${value} = bytes[at++] }`,
      `else if (${head} === 0xcd) { if (at + 2 > end) return null; ${value} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else if (${head} === 0xce) { if (at + 4 > end) return null; ${value} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
    ]
    if (field.min < 0) {
      lines.push(
        `else if (${head} >= 0xe0) ${value} = ${head} - 0x100`,
        `else if (${head} === 0xd0) { if (at >= end) return null; ${value} = (bytes[at++] << 24) >> 24 }`,
        `else if (${head} === 0xd1) { if (at + 2 > end) return null; ${value} = (((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16; at += 2 }`,
        `else if (${head} === 0xd2) { if (at + 4 > end) return null; ${value} = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]; at += 4 }`,
      )
    }

    if (field.kind === 'varint' || field.kind === 'varuint') {
      lines.push(
        `else if (${head} === 0xcb) { if (at + 8 > end) return null; sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]; ${value} = sv.getFloat64(0, false); at += 8; if (!Number.isInteger(${value})) return null }`,
        `else if (${head} === 0xcf) { if (at + 8 > end) return null; sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]; const bg_${tag} = sv.getBigUint64(0, false); at += 8; if (bg_${tag} > 9007199254740991n) return null; ${value} = Number(bg_${tag}) }`,
        `else if (${head} === 0xd3) { if (at + 8 > end) return null; sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]; const bg_${tag} = sv.getBigInt64(0, false); at += 8; if (bg_${tag} < -9007199254740991n || bg_${tag} > 9007199254740991n) return null; ${value} = Number(bg_${tag}) }`,
      )
    }

    lines.push(
      'else return null',
      `if (${value} < ${min} || ${value} > ${max}) return null`,
    )
    return lines.join('\n')
  }

  /**
   * Statements decoding any safe-integer MessagePack value into an existing variable
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param min smallest allowed value
   * @param max largest allowed value
   */
  private static emitReadWideInt(
    value: string,
    tag: string,
    min: number,
    max: number,
  ): string {
    const head = `wh_${tag}`
    return [
      'if (at >= end) return null',
      `const ${head} = bytes[at++]`,
      `if (${head} < 0x80) ${value} = ${head}`,
      `else if (${head} === 0xcc) { if (at >= end) return null; ${value} = bytes[at++] }`,
      `else if (${head} === 0xcd) { if (at + 2 > end) return null; ${value} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else if (${head} === 0xce) { if (at + 4 > end) return null; ${value} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
      `else if (${head} >= 0xe0) ${value} = ${head} - 0x100`,
      `else if (${head} === 0xd0) { if (at >= end) return null; ${value} = (bytes[at++] << 24) >> 24 }`,
      `else if (${head} === 0xd1) { if (at + 2 > end) return null; ${value} = (((bytes[at] << 8) | bytes[at + 1]) << 16) >> 16; at += 2 }`,
      `else if (${head} === 0xd2) { if (at + 4 > end) return null; ${value} = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]; at += 4 }`,
      `else if (${head} === 0xcb) { if (at + 8 > end) return null; sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]; ${value} = sv.getFloat64(0, false); at += 8; if (!Number.isInteger(${value})) return null }`,
      `else if (${head} === 0xcf) { if (at + 8 > end) return null; sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]; const bg_${tag} = sv.getBigUint64(0, false); at += 8; if (bg_${tag} > 9007199254740991n) return null; ${value} = Number(bg_${tag}) }`,
      `else if (${head} === 0xd3) { if (at + 8 > end) return null; sb[0] = bytes[at]; sb[1] = bytes[at + 1]; sb[2] = bytes[at + 2]; sb[3] = bytes[at + 3]; sb[4] = bytes[at + 4]; sb[5] = bytes[at + 5]; sb[6] = bytes[at + 6]; sb[7] = bytes[at + 7]; const bg_${tag} = sv.getBigInt64(0, false); at += 8; if (bg_${tag} < -9007199254740991n || bg_${tag} > 9007199254740991n) return null; ${value} = Number(bg_${tag}) }`,
      'else return null',
      `if (${value} < ${String(min)} || ${value} > ${String(max)}) return null`,
    ].join('\n')
  }

  /**
   * Statements decoding any MessagePack string into an existing variable
   * @param value target variable name
   * @param tag suffix for helper variables
   */
  private static emitReadRawString(value: string, tag: string): string {
    return [
      'if (at >= end) return null',
      `const sh_${tag} = bytes[at++]`,
      `let sl_${tag}`,
      `if ((sh_${tag} & 0xe0) === 0xa0) sl_${tag} = sh_${tag} & 0x1f`,
      `else if (sh_${tag} === 0xd9) { if (at >= end) return null; sl_${tag} = bytes[at++] }`,
      `else if (sh_${tag} === 0xda) { if (at + 2 > end) return null; sl_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else if (sh_${tag} === 0xdb) { if (at + 4 > end) return null; sl_${tag} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
      'else return null',
      `if (at + sl_${tag} > end) return null`,
      `${value} = utf8Slice.call(bytes, at, at + sl_${tag})`,
      `at += sl_${tag}`,
    ].join('\n')
  }

  /**
   * Statements decoding a MessagePack string with length and content checks
   * @param field the text field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param context compilation state
   */
  private static emitReadString(
    field: TextField,
    value: string,
    tag: string,
    context: DecodeContext,
  ): string {
    const checks: string[] = []
    if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
    if (field.max !== null) {
      checks.push(`${value}.length > ${String(field.max)}`)
    }

    const lines = [MessagePackShape.emitReadRawString(value, tag)]
    if (checks.length > 0) {
      lines.push(`if (${checks.join(' || ')}) return null`)
    }

    if (field.hasContentCheck) {
      const textParam = `tf_${String(context.nextConst++)}`
      context.parameters.push(textParam)
      context.values.push(field)
      lines.push(
        `if (${textParam}.checkContent(${value}) !== null) return null`,
      )
    }

    return lines.join('\n')
  }

  /**
   * Statements decoding a MessagePack bin value into an existing variable
   * @param field the bytes field
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   */
  private static emitReadBytes(
    field: BytesField,
    value: string,
    tag: string,
  ): string {
    const checks: string[] = []
    if (field.min > 0) checks.push(`bl_${tag} < ${String(field.min)}`)
    if (field.max !== null) checks.push(`bl_${tag} > ${String(field.max)}`)

    return [
      'if (at >= end) return null',
      `const bh_${tag} = bytes[at++]`,
      `let bl_${tag}`,
      `if (bh_${tag} === 0xc4) { if (at >= end) return null; bl_${tag} = bytes[at++] }`,
      `else if (bh_${tag} === 0xc5) { if (at + 2 > end) return null; bl_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else if (bh_${tag} === 0xc6) { if (at + 4 > end) return null; bl_${tag} = ((bytes[at] * 0x1000000) + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3])) >>> 0; at += 4 }`,
      'else return null',
      `if (at + bl_${tag} > end) return null`,
      ...(checks.length === 0
        ? []
        : [`if (${checks.join(' || ')}) return null`]),
      `${value} = Shape.copySlice(bytes, at, bl_${tag})`,
      `at += bl_${tag}`,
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
