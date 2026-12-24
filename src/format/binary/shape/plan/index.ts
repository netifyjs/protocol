import { DecoderError, EncoderError } from '@netifyjs/netify'

import type { Read } from '../../../bytes/read/index.ts'
import { BinaryTraits } from '../../../bytes/traits/index.ts'
import type { Write } from '../../../bytes/write/index.ts'
import { Compiled } from '../../../../compiled/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import { BigIntField } from '../../../../field/bigint/index.ts'
import { BooleanField } from '../../../../field/boolean/index.ts'
import { BytesField } from '../../../../field/bytes/index.ts'
import { FallbackField } from '../../../../field/fallback/index.ts'
import { ListField } from '../../../../field/list/index.ts'
import { MapField } from '../../../../field/map/index.ts'
import { NestedField } from '../../../../field/nested/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import { OptionalField } from '../../../../field/optional/index.ts'
import { FieldParts } from '../../../../field/parts/index.ts'
import { SetField } from '../../../../field/set/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import { TupleField } from '../../../../field/tuple/index.ts'
import { Packet } from '../../../../packet/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import type { Bound } from '../bound/index.ts'
import type { Decode } from '../decode/index.ts'
import { DirectBits } from '../direct/bits/index.ts'
import type { Encode } from '../encode/index.ts'
import type { Size } from '../size/index.ts'

/**
 * Shared state while inlining the bound of a packet
 */
export type BoundWalk = {
  /**
   * Nested packet classes already on the current walk
   */
  readonly seen: Set<unknown>

  /**
   * Fields inlined so far
   */
  fields: number
}

/**
 * Compiles packet-level read, write and bound functions from field steps
 * @class
 */
export class BinaryShapePlan {
  /**
   * Nested fields a bound can hold inline
   */
  private static readonly mostFields: number = 256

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
   * @param carries whether sizing works values out for the writer
   */
  public static compileBound(
    fixed: number,
    varied: readonly string[],
    variedFields: readonly FieldType<unknown>[],
    sizes: readonly Size[],
    carries: boolean,
  ): Bound {
    if (varied.length === 0) {
      return Compiled.build<Bound>(
        ['fixed'],
        [fixed],
        'return function bound() {\nreturn fixed\n}',
      )
    }

    const parameters: string[] = ['fixed']
    const values: unknown[] = [fixed]
    const steps: string[] = ['let total = fixed']
    const walk: BoundWalk = { seen: new Set<unknown>(), fields: 0 }

    for (let index = 0; index < varied.length; index++) {
      const name = varied[index] ?? ''
      const field = variedFields[index]
      const expression = `packet[${Compiled.key(name)}]`
      const valueName = `v${String(index)}`
      const inline =
        field === undefined
          ? null
          : BinaryShapePlan.inlineBound(
              field,
              valueName,
              String(index),
              walk,
              0,
            )
      if (inline !== null) {
        steps.push(`const ${valueName} = ${expression}`, ...inline)
        continue
      }

      const label = `s${String(index)}`
      parameters.push(label)
      values.push(sizes[index])
      steps.push(`total += ${label}(${expression}${carries ? ', stash' : ''})`)
    }

    return Compiled.build<Bound>(
      parameters,
      values,
      [
        `return function bound(${carries ? 'packet, stash' : 'packet'}) {`,
        ...steps,
        'return total',
        '}',
      ].join('\n'),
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
   * Inline bound statements for a field, or null
   * @param field field descriptor
   * @param value local variable holding the value
   * @param tag suffix for generated variable names
   * @param walk state shared by the whole packet
   * @param depth current inline nesting depth
   */
  private static inlineBound(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    walk: BoundWalk,
    depth: number,
  ): string[] | null {
    if (FallbackField.is(field)) {
      return BinaryShapePlan.inlineBound(
        field.inner,
        value,
        `${tag}_d`,
        walk,
        depth,
      )
    }

    const fixed = BinaryTraits.of(field).most
    if (fixed !== null) {
      return fixed === 0 ? [] : [`total += ${String(fixed)}`]
    }

    if (field instanceof TextField) {
      return [
        `total += ${String(field.prefix)} + (typeof ${value} === 'string' ? 3 * ${value}.length : 0)`,
      ]
    }

    if (field instanceof BytesField) {
      return [
        `total += ${String(field.prefix)} + (${value} instanceof Uint8Array ? ${value}.length : 0)`,
      ]
    }

    if (field instanceof OptionalField) {
      const innerFixed = BinaryTraits.of(field.inner).most
      if (innerFixed !== null) {
        return [`total += ${value} === null ? 1 : ${String(1 + innerFixed)}`]
      }

      const inner = BinaryShapePlan.inlineBound(
        field.inner,
        value,
        `${tag}_o`,
        walk,
        depth,
      )
      if (inner === null) return null

      return ['total += 1', `if (${value} !== null) {`, ...inner, '}']
    }

    if (field instanceof ListField) {
      const itemFixed = BinaryTraits.of(field.item).most
      if (itemFixed !== null) {
        return [
          `total += ${String(field.prefix)} + (Array.isArray(${value}) ? ${value}.length * ${String(itemFixed)} : 0)`,
        ]
      }

      const itemVar = `li_${tag}`
      const inner = BinaryShapePlan.inlineBound(
        field.item,
        itemVar,
        `${tag}_l`,
        walk,
        depth,
      )
      if (inner === null) return null

      return [
        `total += ${String(field.prefix)}`,
        `if (Array.isArray(${value})) {`,
        `for (let idx_${tag} = 0; idx_${tag} < ${value}.length; idx_${tag}++) {`,
        `const ${itemVar} = ${value}[idx_${tag}]`,
        ...inner,
        '}',
        '}',
      ]
    }

    if (field instanceof SetField) {
      const itemFixed = BinaryTraits.of(field.item).most
      if (itemFixed !== null) {
        return [
          `total += ${String(field.prefix)} + (${value} instanceof Set ? ${value}.size * ${String(itemFixed)} : 0)`,
        ]
      }

      const itemVar = `si_${tag}`
      const inner = BinaryShapePlan.inlineBound(
        field.item,
        itemVar,
        `${tag}_s`,
        walk,
        depth,
      )
      if (inner === null) return null

      return [
        `total += ${String(field.prefix)}`,
        `if (${value} instanceof Set) {`,
        `for (const ${itemVar} of ${value}) {`,
        ...inner,
        '}',
        '}',
      ]
    }

    if (field instanceof MapField) {
      const keyFixed = BinaryTraits.of(field.key).most
      const valFixed = BinaryTraits.of(field.value).most
      if (keyFixed !== null && valFixed !== null) {
        return [
          `total += ${String(field.prefix)} + (${value} instanceof Map ? ${value}.size * ${String(keyFixed + valFixed)} : 0)`,
        ]
      }

      const keyVar = `mk_${tag}`
      const valVar = `mv_${tag}`
      const keyLines =
        keyFixed !== null
          ? []
          : BinaryShapePlan.inlineBound(
              field.key,
              keyVar,
              `${tag}_mk`,
              walk,
              depth,
            )
      if (keyLines === null) return null

      const valLines =
        valFixed !== null
          ? []
          : BinaryShapePlan.inlineBound(
              field.value,
              valVar,
              `${tag}_mv`,
              walk,
              depth,
            )
      if (valLines === null) return null

      const fixedPerEntry = (keyFixed ?? 0) + (valFixed ?? 0)
      const body: string[] = []
      if (fixedPerEntry > 0) {
        body.push(`total += ${value}.size * ${String(fixedPerEntry)}`)
      }

      if (keyLines.length > 0 && valLines.length > 0) {
        body.push(
          `for (const [${keyVar}, ${valVar}] of ${value}) {`,
          ...keyLines,
          ...valLines,
          '}',
        )
      } else if (keyLines.length > 0) {
        body.push(
          `for (const ${keyVar} of ${value}.keys()) {`,
          ...keyLines,
          '}',
        )
      } else if (valLines.length > 0) {
        body.push(
          `for (const ${valVar} of ${value}.values()) {`,
          ...valLines,
          '}',
        )
      }

      if (body.length === 0) return [`total += ${String(field.prefix)}`]

      return [
        `total += ${String(field.prefix)}`,
        `if (${value} instanceof Map) {`,
        ...body,
        '}',
      ]
    }

    if (TupleField.is(field)) {
      let fixedTotal = 0
      const variedLines: string[] = []
      for (let index = 0; index < field.items.length; index++) {
        const item = field.items[index]
        if (item === undefined) continue

        const itemFixed = BinaryTraits.of(item).most
        if (itemFixed !== null) {
          fixedTotal += itemFixed
          continue
        }

        const itemVar = `ti_${tag}_${String(index)}`
        const inner = BinaryShapePlan.inlineBound(
          item,
          itemVar,
          `${tag}_t${String(index)}`,
          walk,
          depth,
        )
        if (inner === null) return null

        variedLines.push(
          `const ${itemVar} = ${value}[${String(index)}]`,
          ...inner,
        )
      }

      const lines: string[] = []
      if (fixedTotal > 0) lines.push(`total += ${String(fixedTotal)}`)
      if (variedLines.length > 0) {
        lines.push(`if (Array.isArray(${value})) {`, ...variedLines, '}')
      }

      return lines
    }

    if (field instanceof NestedField) {
      if (depth >= 8 || walk.seen.has(field.type)) return null
      if (field.type.schema.entries.length > 16) return null
      if (walk.fields >= BinaryShapePlan.mostFields) return null

      const subDepth = FieldParts.depth(field.type)
      if (subDepth === null || depth + 1 + subDepth >= DirectBits.deepest) {
        return null
      }

      walk.seen.add(field.type)
      walk.fields += field.type.schema.entries.length
      let fixedTotal = 0
      const variedLines: string[] = []
      for (let index = 0; index < field.type.schema.entries.length; index++) {
        const entry = field.type.schema.entries[index]
        if (entry === undefined) continue

        const entryFixed = BinaryTraits.of(entry.field).most
        if (entryFixed !== null) {
          fixedTotal += entryFixed
          continue
        }

        const entryVar = `nf_${tag}_${String(index)}`
        const inner = BinaryShapePlan.inlineBound(
          entry.field,
          entryVar,
          `${tag}_n${String(index)}`,
          walk,
          depth + 1,
        )
        if (inner === null) {
          walk.seen.delete(field.type)
          return null
        }

        variedLines.push(
          `const ${entryVar} = ${value}[${Compiled.key(entry.name)}]`,
          ...inner,
        )
      }

      walk.seen.delete(field.type)
      const body: string[] = []
      if (fixedTotal > 0) body.push(`total += ${String(fixedTotal)}`)
      body.push(...variedLines)
      if (body.length === 0) return []

      return [
        `if (typeof ${value} === 'object' && ${value} !== null) {`,
        ...body,
        '}',
      ]
    }

    return null
  }
}
