import { EncoderError } from '@netifyjs/netify'

import { Compiled } from '../../../../compiled/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import { ChoiceField } from '../../../../field/choice/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../../field/discriminated/index.ts'
import type { FallbackField } from '../../../../field/fallback/index.ts'
import {
  type FamilyTable,
  FieldFamily,
} from '../../../../field/family/index.ts'
import type { ListField } from '../../../../field/list/index.ts'
import { LiteralField } from '../../../../field/literal/index.ts'
import type { MapField } from '../../../../field/map/index.ts'
import type { NestedField } from '../../../../field/nested/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import type { OptionalField } from '../../../../field/optional/index.ts'
import type { SetField } from '../../../../field/set/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import type { TransformField } from '../../../../field/transform/index.ts'
import type { TupleField } from '../../../../field/tuple/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import type { Stash } from '../../../stash/index.ts'
import type { TreeFields } from '../../../tree/index.ts'
import { TreeRepeats } from '../../../tree/repeats/index.ts'
import { ShapeBytes } from '../bytes/index.ts'
import { MessagePackIsland } from '../island/index.ts'
import { ShapePlan } from '../plan/index.ts'
import { ShapeWriters } from '../writers/index.ts'

/**
 * Writes a packet's MessagePack body into a target array and says how many bytes it took
 */
type Encode = (packet: object, target: Uint8Array, offset: number) => number

/**
 * Compiles direct MessagePack body encoders for schemas
 * @class
 */
export class EncodeCompiler {
  /**
   * Families left to an island
   */
  private static readonly none = (): null => null

  /**
   * Writes values with nothing inside
   * @param field what it holds
   * @param value variable it goes through
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  private static readonly leaf = (
    field: FieldType<unknown>,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string | null => ShapeWriters.emitScalar(field, value, tag, plan)

  /**
   * How every family is written
   */
  private static readonly table: FamilyTable<
    [string, string, ShapePlan],
    string | null
  > = {
    number: EncodeCompiler.leaf,
    quantized: EncodeCompiler.leaf,
    bigint: EncodeCompiler.leaf,
    boolean: EncodeCompiler.leaf,
    text: EncodeCompiler.leaf,
    bytes: EncodeCompiler.leaf,
    uuid: EncodeCompiler.leaf,
    flags: EncodeCompiler.leaf,
    date: EncodeCompiler.leaf,
    choice: EncodeCompiler.leaf,
    literal: EncodeCompiler.leaf,
    list: (
      field: ListField<unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => {
      const itemVar = `li_${tag}`
      const inner = EncodeCompiler.emitValue(
        field.item,
        itemVar,
        `${tag}_l`,
        plan,
      )
      const fieldName = `f_${tag}`
      plan.bind(fieldName, field)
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
    },
    set: (
      field: SetField<unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => {
      const itemVar = `si_${tag}`
      const inner = EncodeCompiler.emitValue(
        field.item,
        itemVar,
        `${tag}_s`,
        plan,
      )
      const fieldName = `f_${tag}`
      plan.bind(fieldName, field)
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
    },
    tuple: (
      field: TupleField<readonly unknown[]>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => {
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
        const inner = EncodeCompiler.emitValue(
          item,
          itemVar,
          `${tag}_t${String(index)}`,
          plan,
        )
        lines.push(`const ${itemVar} = ${value}[${String(index)}]`, inner)
      }

      return lines.join('\n')
    },
    map: (
      field: MapField<unknown, unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => {
      if (!ShapeWriters.keyed(field.key)) return null

      const keyVar = `mk_${tag}`
      const itemVar = `mv_${tag}`
      const keyTag = `${tag}_mk`
      const valStep = EncodeCompiler.emitValue(
        field.value,
        itemVar,
        `${tag}_mv`,
        plan,
      )
      const fieldName = `f_${tag}`
      plan.bind(fieldName, field)
      const mapChecks = [`!(${value} instanceof Map)`]
      if (field.min > 0) mapChecks.push(`${value}.size < ${String(field.min)}`)
      if (field.max !== null) {
        mapChecks.push(`${value}.size > ${String(field.max)}`)
      }

      const keyLines = EncodeCompiler.emitMapKey(
        field.key,
        keyVar,
        keyTag,
        plan,
      )
      return [
        `if (${mapChecks.join(' || ')}) throw new Failure(${fieldName}.refusal(${value}) ?? 'Map is invalid')`,
        `const ml_${tag} = ${value}.size`,
        `if (ml_${tag} < 0x10) { target[at++] = 0x80 | ml_${tag} }`,
        `else if (ml_${tag} < 0x10000) { target[at++] = 0xde; target[at++] = ml_${tag} >>> 8; target[at++] = ml_${tag} }`,
        `else { target[at++] = 0xdf; target[at++] = ml_${tag} >>> 24; target[at++] = ml_${tag} >>> 16; target[at++] = ml_${tag} >>> 8; target[at++] = ml_${tag} }`,
        `for (const [${keyVar}, ${itemVar}] of ${value}) {`,
        ...keyLines,
        valStep,
        '}',
      ].join('\n')
    },
    union: EncodeCompiler.none,
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => EncodeCompiler.emitDiscriminated(field, value, plan),
    optional: (
      field: OptionalField<unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => {
      const inner = EncodeCompiler.emitValue(
        field.inner,
        value,
        `${tag}_o`,
        plan,
      )
      return `if (${value} === null) { target[at++] = 0xc0 } else {\n${inner}\n}`
    },
    nested: (
      field: NestedField<unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => EncodeCompiler.emitNested(field, value, plan),
    json: EncodeCompiler.none,
    transform: (
      field: TransformField<unknown, unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => {
      const wire = `tw_${tag}`
      plan.stashes = true
      return [
        `const ${wire} = stash[taken++]`,
        EncodeCompiler.emitValue(field.inner, wire, `${tag}_w`, plan),
      ].join('\n')
    },
    fallback: (
      field: FallbackField<unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null =>
      EncodeCompiler.emitValue(field.inner, value, `${tag}_d`, plan),
    custom: EncodeCompiler.none,
  }

  /**
   * Compiles the direct MessagePack body encoder, or null
   * @param head pre-encoded prefix bytes
   * @param keyBytes pre-encoded key bytes per field
   * @param type the packet class
   */
  public static compile<P>(
    head: Uint8Array,
    keyBytes: readonly Uint8Array[],
    type: SchemaType<P>,
    fields: TreeFields,
    stash: Stash,
  ): Encode {
    const schema = type.schema
    const entries = schema.entries
    const plan = new ShapePlan(
      fields,
      [
        'schema',
        'Failure',
        'Shape',
        'Uuid',
        'sb',
        'sv',
        'su32',
        'sf64',
        'si64',
        'su64',
      ],
      [
        schema,
        EncoderError,
        ShapeBytes,
        UuidField,
        ShapeBytes.scratchBytes,
        ShapeBytes.scratchView,
        ShapeBytes.scratchU32,
        ShapeBytes.scratchF64,
        ShapeBytes.scratchI64,
        ShapeBytes.scratchU64,
      ],
    )
    const steps: string[] = [
      ...(schema.rules.length > 0
        ? [
            'const reason = schema.breach(packet)',
            'if (reason !== null) throw new Failure(reason)',
          ]
        : []),
      ...ShapeWriters.emitCopy(head, plan),
    ]

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      const step = EncodeCompiler.emitValue(
        entry.field,
        valueName,
        String(index),
        plan,
      )
      if (index > 0) {
        const keyBuffer = keyBytes[index]
        if (keyBuffer !== undefined) {
          steps.push(...ShapeWriters.emitCopy(keyBuffer, plan))
        }
      }

      steps.push(`const ${valueName} = packet[${Compiled.key(entry.name)}]`)
      steps.push(step)
    }

    steps.push('return at - offset')

    const preamble = ['let at = offset', 'let depth = 0']
    if (plan.stashes) {
      plan.bind('held', stash)
      preamble.push(
        'const stash = held.take(packet)',
        "if (stash === null) throw new Failure('Packet has no size yet')",
        'let taken = 0',
      )
    }

    return Compiled.build<Encode>(
      plan.parameters,
      plan.values,
      [
        'return function write(packet, target, offset) {',
        ...preamble,
        plan.nesting.settle(steps),
        '}',
      ].join('\n'),
    )
  }

  /**
   * Statements validating and writing a MessagePack map key
   * @param field map key field
   * @param value local variable holding the key
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  private static emitMapKey(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string[] {
    if (field instanceof UuidField) {
      const lines = [
        'target[at] = 0xd9',
        'target[at + 1] = 36',
        `if (typeof ${value} !== 'string' || !Uuid.writeText(${value}, target, at + 2)) throw new Failure('UUID is invalid')`,
        'at += 38',
      ]
      if (field.rules.length > 0) {
        const ruleParam = `rkf_${tag}`
        plan.bind(ruleParam, field)
        lines.push(
          `const rkr_${tag} = ${ruleParam}.breach(${value})`,
          `if (rkr_${tag} !== null) throw new Failure(rkr_${tag})`,
        )
      }

      return lines
    }

    const keyCheck = ShapeWriters.emitCheckMapKey(field, value, tag, plan)
    if (field instanceof NumberField) {
      const write = field.whole
        ? `at = Shape.writeIntKey(target, at, ${value})`
        : `at = Shape.writeString(target, at, String(${value}))`
      return [keyCheck, write]
    }

    if (ChoiceField.is(field)) {
      const lines: string[] = []
      if (field.indexOf('__proto__') >= 0) {
        lines.push(
          `if (${value} === '__proto__') throw new Failure('Key is invalid')`,
        )
      }

      lines.push(keyCheck, `at = Shape.writeString(target, at, ${value})`)
      return lines
    }

    if (field instanceof TextField) {
      return [
        `if (${value} === '__proto__') throw new Failure('Key is invalid')`,
        keyCheck,
        `at = Shape.writeString(target, at, ${value})`,
      ]
    }

    if (field instanceof LiteralField) {
      const encoded = ShapeBytes.encodeName(String(field.value))
      return [
        `if (${value} === '__proto__') throw new Failure('Key is invalid')`,
        keyCheck,
        ...ShapeWriters.emitCopy(encoded, plan),
      ]
    }

    return [
      `if (${value} === '__proto__') throw new Failure('Key is invalid')`,
      keyCheck,
      `at = Shape.writeString(target, at, typeof ${value} === 'string' ? ${value} : String(${value}))`,
    ]
  }

  /**
   * Statements validating and writing one MessagePack field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  private static emitValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string {
    const code = EncodeCompiler.emitValueBody(field, value, tag, plan)
    if (code === null) {
      plan.stashes = true
      return MessagePackIsland.emitWrite(tag)
    }

    if (field.rules.length === 0) return code

    const ruleParam = `rf_${tag}`
    plan.bind(ruleParam, field)
    return `${code}\nconst rr_${tag} = ${ruleParam}.breach(${value})\nif (rr_${tag} !== null) throw new Failure(rr_${tag})`
  }

  /**
   * Unwrapped encode statements for one MessagePack field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  private static emitValueBody(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string | null {
    if (TreeRepeats.whole(field)) return null

    return FieldFamily.run<[string, string, ShapePlan], string | null>(
      EncodeCompiler.table,
      field,
      value,
      tag,
      plan,
    )
  }

  /**
   * Statements writing a nested schema value via a reusable helper, or null
   * @param field nested schema field
   * @param value local variable holding the nested value
   * @param plan compilation state
   */
  private static emitNested(
    field: NestedField<unknown>,
    value: string,
    plan: ShapePlan,
  ): string | null {
    if (field.type.schema.entries.length > 0xffff) return null

    return plan.nesting.write(
      field.type,
      value,
      (id: number): readonly string[] =>
        EncodeCompiler.nestedSteps(field, id, plan),
    )
  }

  /**
   * Statements writing a nested packet from `packet`
   * @param field nested schema field
   * @param helperId number its variables carry
   * @param plan compilation state
   */
  private static nestedSteps(
    field: NestedField<unknown>,
    helperId: number,
    plan: ShapePlan,
  ): readonly string[] {
    const nestedSchema = field.type.schema
    const count = nestedSchema.entries.length
    const nestedSteps: string[] = [
      "if (typeof packet !== 'object' || packet === null) throw new Failure('Packet is invalid')",
      `if (depth >= ${String(ShapeBytes.deepest)}) throw new Failure('Value is too deep')`,
      'depth += 1',
    ]
    if (nestedSchema.rules.length > 0) {
      const schemaParam = `ns_${String(helperId)}`
      plan.bind(schemaParam, nestedSchema)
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

      const encodedKey = ShapeBytes.encodeName(entry.name)
      const subKey = Compiled.key(entry.name)
      const subVar = `nv_${String(helperId)}_${String(index)}`
      const step = EncodeCompiler.emitValue(
        entry.field,
        subVar,
        `n${String(helperId)}_${String(index)}`,
        plan,
      )
      nestedSteps.push(
        `const ${subVar} = packet[${subKey}]`,
        ...ShapeWriters.emitCopy(encodedKey, plan),
        step,
      )
    }

    nestedSteps.push('depth -= 1')
    return nestedSteps
  }

  /**
   * Statements writing a discriminated union value via a reusable helper, or null
   * @param field discriminated union field
   * @param value local variable holding the variant instance
   * @param plan compilation state
   */
  private static emitDiscriminated(
    field: DiscriminatedField<DiscriminatedVariants>,
    value: string,
    plan: ShapePlan,
  ): string | null {
    const tagBytes = ShapeBytes.tagBytes(field)
    if (tagBytes === null) return null

    return plan.nesting.write(field, value, (id: number): readonly string[] =>
      EncodeCompiler.variantSteps(field, tagBytes, id, plan),
    )
  }

  /**
   * Statements writing a discriminated union from `packet`
   * @param field discriminated union field
   * @param tagBytes its tag as key bytes
   * @param helperId number its variables carry
   * @param plan compilation state
   */
  private static variantSteps(
    field: DiscriminatedField<DiscriminatedVariants>,
    tagBytes: Uint8Array,
    helperId: number,
    plan: ShapePlan,
  ): readonly string[] {
    const helperSteps: string[] = [
      "if (typeof packet !== 'object' || packet === null) throw new Failure('Variant is unknown')",
      `if (depth >= ${String(ShapeBytes.deepest)}) throw new Failure('Value is too deep')`,
      'depth += 1',
      'switch (packet.constructor) {',
    ]
    for (
      let variantIndex = 0;
      variantIndex < field.entries.length;
      variantIndex++
    ) {
      const variant = field.entries[variantIndex]
      if (variant === undefined) continue

      const nameBytes = ShapeBytes.encodeKey(variant.name)
      const variantSchema = variant.type.schema
      const variantEntries = variantSchema.entries
      const total = 1 + variantEntries.length
      if (nameBytes === null) continue

      const typeParam = `wdt_${String(helperId)}_${String(variantIndex)}`
      plan.bind(typeParam, variant.type)

      const mapHeader =
        total <= 15
          ? Uint8Array.of(0x80 | total)
          : Uint8Array.of(0xde, total >>> 8, total & 0xff)
      const variantHead = ShapeBytes.join([mapHeader, tagBytes, nameBytes])
      const variantSteps: string[] = []
      if (variantSchema.rules.length > 0) {
        const schemaParam = `wds_${String(helperId)}_${String(variantIndex)}`
        plan.bind(schemaParam, variantSchema)
        variantSteps.push(
          `const dr = ${schemaParam}.breach(packet)`,
          'if (dr !== null) throw new Failure(dr)',
        )
      }

      variantSteps.push(...ShapeWriters.emitCopy(variantHead, plan))
      for (let index = 0; index < variantEntries.length; index++) {
        const entry = variantEntries[index]
        if (entry === undefined) continue

        const encodedKey = ShapeBytes.encodeName(entry.name)
        const subKey = Compiled.key(entry.name)
        const subVar = `dv_${String(helperId)}_${String(variantIndex)}_${String(index)}`
        const step = EncodeCompiler.emitValue(
          entry.field,
          subVar,
          `d${String(helperId)}_${String(variantIndex)}_${String(index)}`,
          plan,
        )
        variantSteps.push(
          `const ${subVar} = packet[${subKey}]`,
          ...ShapeWriters.emitCopy(encodedKey, plan),
          step,
        )
      }

      helperSteps.push(`case ${typeParam}: {`, ...variantSteps, 'break', '}')
    }

    helperSteps.push(
      "default: throw new Failure('Variant is unknown')",
      '}',
      'depth -= 1',
    )
    return helperSteps
  }
}
