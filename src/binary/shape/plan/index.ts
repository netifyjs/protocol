import { DecoderError, EncoderError } from '@netifyjs/netify'

import { Compiled } from '../../../compiled/index.ts'
import type { FieldType } from '../../../field/base/index.ts'
import { BigIntField } from '../../../field/bigint/index.ts'
import { BooleanField } from '../../../field/boolean/index.ts'
import { BytesField } from '../../../field/bytes/index.ts'
import { NumberField } from '../../../field/number/index.ts'
import { TextField } from '../../../field/text/index.ts'
import { Packet } from '../../../packet/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import type { Bound } from '../bound/index.ts'
import type { Decode } from '../decode/index.ts'
import { DirectBits } from '../direct/bits/index.ts'
import type { Encode } from '../encode/index.ts'
import type { Read } from '../read/index.ts'
import type { Size } from '../size/index.ts'
import type { Write } from '../write/index.ts'

/**
 * Compiles packet-level read, write and bound functions from field steps
 * @class
 */
export class BinaryShapePlan {
  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Compiles field readers into one packet decoder
   * @param type packet class
   * @param names field names in wire order
   * @param reads field readers in wire order
   */
  public static compileDecode<P>(
    type: SchemaType<P>,
    names: readonly string[],
    reads: readonly Read[],
  ): Decode<P> {
    const entries = type.schema.entries
    const keys = names.map((name: string): string => Compiled.key(name))
    const check =
      type.schema.rules.length > 0
        ? 'const reason = schema.breach(packet)\nif (reason !== null) throw new Failure(reason)\n'
        : ''
    const maker = Packet.maker<P>(type)
    const parameters: string[] = ['type', 'schema', 'Failure']
    const values: unknown[] = [type, type.schema, DecoderError]
    if (maker !== null) {
      parameters.push('make')
      values.push(maker)
    }

    const steps: string[] = []
    for (let index = 0; index < keys.length; index++) {
      const field = entries[index]?.field
      const inline =
        field === undefined ? null : BinaryShapePlan.inlineRead(field)
      if (inline !== null) {
        steps.push(`const v${String(index)} = ${inline}`)
        continue
      }

      const label = `r${String(index)}`
      parameters.push(label)
      values.push(reads[index])
      steps.push(`const v${String(index)} = ${label}(reader)`)
    }

    const buildPacket =
      maker === null
        ? `type.from({ ${keys.map((key: string, index: number): string => `${key}: v${String(index)}`).join(', ')} })`
        : `new make(${keys.map((_: string, index: number): string => `v${String(index)}`).join(', ')})`
    return Compiled.build<Decode<P>>(
      parameters,
      values,
      [
        'return function read(reader) {',
        ...steps,
        `const packet = ${buildPacket}`,
        check,
        'return packet',
        '}',
      ].join('\n'),
    )
  }

  /**
   * Compiles field writers into one packet encoder
   * @param type packet class
   * @param names field names in wire order
   * @param writes field writers in wire order
   */
  public static compileEncode(
    type: SchemaType<unknown>,
    names: readonly string[],
    writes: readonly Write[],
  ): Encode {
    const entries = type.schema.entries
    const keys = names.map((name: string): string => Compiled.key(name))
    const check =
      type.schema.rules.length > 0
        ? 'const reason = schema.breach(packet)\nif (reason !== null) throw new Failure(reason)\n'
        : ''
    const parameters: string[] = ['schema', 'Failure']
    const values: unknown[] = [type.schema, EncoderError]
    const steps: string[] = []

    for (let index = 0; index < keys.length; index++) {
      const key = keys[index] ?? '""'
      const field = entries[index]?.field
      const valueName = `v${String(index)}`
      const fieldName = `f${String(index)}`
      const inline =
        field === undefined
          ? null
          : BinaryShapePlan.inlineWrite(field, valueName, fieldName)
      if (inline !== null) {
        parameters.push(fieldName)
        values.push(field)
        steps.push(`const ${valueName} = packet[${key}]`)
        steps.push(inline)
        continue
      }

      const label = `w${String(index)}`
      parameters.push(label)
      values.push(writes[index])
      steps.push(`${label}(packet[${key}], writer)`)
    }

    return Compiled.build<Encode>(
      parameters,
      values,
      ['return function write(packet, writer) {', check, ...steps, '}'].join(
        '\n',
      ),
    )
  }

  /**
   * Compiles field sizers into one packet byte bounder
   * @param fixed total width of fixed-size fields
   * @param varied names of variable-width fields
   * @param variedFields variable-width field descriptors
   * @param sizes sizers for variable-width fields
   */
  public static compileBound(
    fixed: number,
    varied: readonly string[],
    variedFields: readonly FieldType<unknown>[],
    sizes: readonly Size[],
  ): Bound {
    const parameters: string[] = ['fixed']
    const values: unknown[] = [fixed]
    const sized: string[] = ['fixed']

    for (let index = 0; index < varied.length; index++) {
      const name = varied[index] ?? ''
      const field = variedFields[index]
      const expression = `packet[${Compiled.key(name)}]`
      const inline =
        field === undefined
          ? null
          : BinaryShapePlan.inlineSize(field, expression)
      if (inline !== null) {
        sized.push(inline)
        continue
      }

      const label = `s${String(index)}`
      parameters.push(label)
      values.push(sizes[index])
      sized.push(`${label}(${expression})`)
    }

    return Compiled.build<Bound>(
      parameters,
      values,
      `return function bound(packet) {\nreturn ${sized.join(' + ')}\n}`,
    )
  }

  /**
   * Inline read expression for an unruled primitive field, or null
   * @param field field descriptor
   */
  private static inlineRead(field: FieldType<unknown>): string | null {
    if (field.ruled) return null
    if (field instanceof NumberField) {
      return `reader.${DirectBits.numberMethod(field.kind)}()`
    }

    if (field instanceof BigIntField) {
      return field.kind === 'int64' ? 'reader.int64()' : 'reader.uint64()'
    }

    if (field instanceof TextField) {
      return `reader.string(${String(field.prefix)})`
    }

    if (field instanceof BytesField) {
      return field.prefix === 0
        ? 'reader.rest()'
        : `reader.blob(${String(field.prefix)})`
    }

    return null
  }

  /**
   * Inline check and write statements for a simple field, or null
   * @param field field descriptor
   * @param value local variable holding the field value
   * @param owner bound variable holding the field
   */
  private static inlineWrite(
    field: FieldType<unknown>,
    value: string,
    owner: string,
  ): string | null {
    if (field.rules.length > 0) return null
    if (field instanceof NumberField) {
      const method = DirectBits.numberMethod(field.kind)
      const check = DirectBits.numberCheck(field, value)
      return `if (${check}) throw new Failure(${owner}.refusal(${value}) ?? 'Number is invalid')\nwriter.${method}(${value})`
    }

    if (field instanceof BooleanField) {
      return `if (typeof ${value} !== 'boolean') throw new Failure(${owner}.refusal(${value}) ?? 'Boolean is invalid')\nwriter.boolean(${value})`
    }

    if (field instanceof TextField && !field.hasContentCheck) {
      const checks = [`typeof ${value} !== 'string'`]
      if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
      if (field.max !== null) {
        checks.push(`${value}.length > ${String(field.max)}`)
      }

      return `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Text is invalid')\nwriter.string(${value}, ${String(field.prefix)})`
    }

    if (field instanceof BytesField) {
      const checks = [`!(${value} instanceof Uint8Array)`]
      if (field.fixed !== null) {
        checks.push(`${value}.length !== ${String(field.fixed)}`)
      } else {
        if (field.min > 0) checks.push(`${value}.length < ${String(field.min)}`)
        if (field.max !== null) {
          checks.push(`${value}.length > ${String(field.max)}`)
        }
      }

      const call =
        field.fixed !== null || field.prefix === 0
          ? `writer.bytes(${value})`
          : `writer.blob(${value}, ${String(field.prefix)})`
      return `if (${checks.join(' || ')}) throw new Failure(${owner}.refusal(${value}) ?? 'Bytes are invalid')\n${call}`
    }

    return null
  }

  /**
   * Inline bound expression for a variable primitive field, or null
   * @param field field descriptor
   * @param value expression reading the field from the packet
   */
  private static inlineSize(
    field: FieldType<unknown>,
    value: string,
  ): string | null {
    if (field instanceof TextField) {
      return `(${String(field.prefix)} + (typeof ${value} === 'string' ? 3 * ${value}.length : 0))`
    }

    if (field instanceof BytesField) {
      return `(${String(field.prefix)} + (${value} instanceof Uint8Array ? ${value}.length : 0))`
    }

    return null
  }
}
