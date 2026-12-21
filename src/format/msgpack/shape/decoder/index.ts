import { Runtime } from '@netifyjs/netify'

import { Compiled } from '../../../compiled/index.ts'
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
import type { MapField } from '../../../../field/map/index.ts'
import type { NestedField } from '../../../../field/nested/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import { OptionalField } from '../../../../field/optional/index.ts'
import type { SetField } from '../../../../field/set/index.ts'
import { TextField } from '../../../../field/text/index.ts'
import type { TransformField } from '../../../../field/transform/index.ts'
import type { TupleField } from '../../../../field/tuple/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import { Packet } from '../../../../packet/index.ts'
import type {
  Schema,
  SchemaEntry,
  SchemaType,
} from '../../../../schema/index.ts'
import type { TreeFields } from '../../../tree/index.ts'
import { TreeRepeats } from '../../../tree/repeats/index.ts'
import { ShapeBytes } from '../bytes/index.ts'
import { MessagePackIsland } from '../island/index.ts'
import { ShapePlan } from '../plan/index.ts'
import { ShapeReaders } from '../readers/index.ts'

/**
 * Reads a packet straight off MessagePack map entries, or null
 */
type Decode<P> = (
  bytes: Uint8Array,
  start: number,
  end: number,
  count: number,
) => P | null

/**
 * Compiles direct schema-order MessagePack decoders
 * @class
 */
export class DecodeCompiler {
  /**
   * Families left to an island
   */
  private static readonly none = (): null => null

  /**
   * Reads values with nothing inside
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
  ): string | null => ShapeReaders.emitScalar(field, value, tag, plan)

  /**
   * How every family is read
   */
  private static readonly table: FamilyTable<
    [string, string, ShapePlan],
    string | null
  > = {
    number: DecodeCompiler.leaf,
    quantized: DecodeCompiler.leaf,
    bigint: DecodeCompiler.leaf,
    boolean: DecodeCompiler.leaf,
    text: DecodeCompiler.leaf,
    bytes: DecodeCompiler.leaf,
    uuid: DecodeCompiler.leaf,
    flags: DecodeCompiler.leaf,
    date: DecodeCompiler.leaf,
    choice: DecodeCompiler.leaf,
    literal: DecodeCompiler.leaf,
    list: (
      field: ListField<unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => {
      const itemVar = `li_${tag}`
      const inner = DecodeCompiler.emitValue(
        field.item,
        itemVar,
        `${tag}_l`,
        plan,
      )
      const lines = [
        `if (depth >= ${String(ShapeBytes.deepest)}) return null`,
        'if (at >= end) return null',
        `const lh_${tag} = bytes[at++]`,
        `let lc_${tag}`,
        `if ((lh_${tag} & 0xf0) === 0x90) lc_${tag} = lh_${tag} & 0x0f`,
        `else if (lh_${tag} === 0xdc) { if (at + 2 > end) return null; lc_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (lh_${tag} === 0xdd) { if (at + 4 > end) return null; lc_${tag} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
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
    },
    set: (
      field: SetField<unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => {
      const itemVar = `si_${tag}`
      const inner = DecodeCompiler.emitValue(
        field.item,
        itemVar,
        `${tag}_s`,
        plan,
      )
      const lines = [
        `if (depth >= ${String(ShapeBytes.deepest)}) return null`,
        'if (at >= end) return null',
        `const ah_${tag} = bytes[at++]`,
        `let ec_${tag}`,
        `if ((ah_${tag} & 0xf0) === 0x90) ec_${tag} = ah_${tag} & 0x0f`,
        `else if (ah_${tag} === 0xdc) { if (at + 2 > end) return null; ec_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
        `else if (ah_${tag} === 0xdd) { if (at + 4 > end) return null; ec_${tag} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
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
    },
    tuple: (
      field: TupleField<readonly unknown[]>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => {
      const length = field.items.length
      const lines = [
        `if (depth >= ${String(ShapeBytes.deepest)}) return null`,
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
        const inner = DecodeCompiler.emitValue(
          item,
          itemVar,
          `${tag}_t${String(index)}`,
          plan,
        )
        lines.push(`let ${itemVar}`, inner)
        itemVars.push(itemVar)
      }

      lines.push('depth -= 1', `${value} = [${itemVars.join(', ')}]`)
      return lines.join('\n')
    },
    map: (
      field: MapField<unknown, unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => DecodeCompiler.emitMap(field, value, tag, plan),
    union: DecodeCompiler.none,
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => DecodeCompiler.emitDiscriminated(field, value, plan),
    optional: (
      field: OptionalField<unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => {
      const inner = DecodeCompiler.emitValue(
        field.inner,
        value,
        `${tag}_o`,
        plan,
      )
      return [
        'if (at >= end) return null',
        `if (bytes[at] === 0xc0) { ${value} = null; at += 1 } else {`,
        inner,
        '}',
      ].join('\n')
    },
    nested: (
      field: NestedField<unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => DecodeCompiler.emitNested(field, value, plan),
    json: DecodeCompiler.none,
    transform: (
      field: TransformField<unknown, unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null => {
      const wire = `tw_${tag}`
      const owner = `tr_${tag}`
      plan.bind(owner, field)
      return [
        `let ${wire}`,
        DecodeCompiler.emitValue(field.inner, wire, `${tag}_w`, plan),
        `try { ${value} = ${owner}.decode(${wire}) } catch { return null }`,
        `if (${owner}.wireFault(${value}) !== null) return null`,
      ].join('\n')
    },
    fallback: (
      field: FallbackField<unknown>,
      value: string,
      tag: string,
      plan: ShapePlan,
    ): string | null =>
      DecodeCompiler.emitValue(field.inner, value, `${tag}_d`, plan),
    custom: DecodeCompiler.none,
  }

  /**
   * Compiles a direct decoder for fields in schema order, or null
   * @param keyBytes pre-encoded key bytes per field
   * @param type the packet class
   */
  public static compile<P>(
    keyBytes: readonly Uint8Array[],
    type: SchemaType<P>,
    treeFields: TreeFields,
  ): Decode<P> {
    const schema = type.schema
    const entries = schema.entries
    const maker = Packet.maker<P>(type)
    const plan = new ShapePlan(
      treeFields,
      [
        'type',
        'runtimeBytes',
        'Shape',
        'Uuid',
        'sb',
        'sv',
        'su32',
        'sf32',
        'sf64',
        'si64',
        'su64',
      ],
      [
        type,
        ShapeBytes.runtimeBytes,
        ShapeBytes,
        UuidField,
        ShapeBytes.scratchBytes,
        ShapeBytes.scratchView,
        ShapeBytes.scratchU32,
        ShapeBytes.scratchF32,
        ShapeBytes.scratchF64,
        ShapeBytes.scratchI64,
        ShapeBytes.scratchU64,
      ],
    )
    if (maker !== null) plan.bind('make', maker)
    if (schema.rules.length > 0) plan.bind('schema', schema)

    const steps: string[] = []
    const fields: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      const key = keyBytes[index]
      if (entry === undefined || key === undefined) continue

      const valueName = `v${String(index)}`
      const step = DecodeCompiler.emitValue(
        entry.field,
        valueName,
        String(index),
        plan,
      )
      steps.push(
        DecodeCompiler.emitEntry(entry.field, key, valueName, step, 'missing'),
      )
      fields.push(`${Compiled.key(entry.name)}: ${valueName}`)
      args.push(valueName)
    }

    const gaps = DecodeCompiler.gaps(schema)
    steps.push('if (at !== end) return null')
    if (gaps > 0) steps.push('if (missing !== 0) return null')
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

    const preamble = ['let at = start', 'let depth = 1', ...plan.helpers]
    if (gaps > 0) {
      preamble.push(`let missing = ${String(1 + entries.length)} - count`)
    }

    return Compiled.build<Decode<P>>(
      plan.parameters,
      plan.values,
      [
        'return function read(bytes, start, end, count) {',
        ...preamble,
        ...steps,
        '}',
      ].join('\n'),
    )
  }

  /**
   * How many fields of a packet can be left out
   * @param schema fields in wire order
   */
  public static gaps(schema: Schema): number {
    return schema.entries.filter((entry: SchemaEntry): boolean =>
      DecodeCompiler.omittable(entry.field),
    ).length
  }

  /**
   * Whether a field can be left out of its map
   * @param field what it holds
   */
  private static omittable(field: FieldType<unknown>): boolean {
    return field instanceof OptionalField && field.rules.length === 0
  }

  /**
   * Statements for one key of a map and its value
   * @param field what it holds
   * @param key its name, encoded
   * @param value variable that receives it
   * @param step statements reading the value
   * @param missing variable counting the keys left out
   */
  private static emitEntry(
    field: FieldType<unknown>,
    key: Uint8Array,
    value: string,
    step: string,
    missing: string,
  ): string {
    if (!DecodeCompiler.omittable(field)) {
      return [ShapeReaders.emitKeyMatch(key), `let ${value}`, step].join('\n')
    }

    return [
      `let ${value} = null`,
      `if (${ShapeReaders.emitKeyTest(key)}) ${missing} -= 1`,
      `else { at += ${String(key.length)}`,
      step,
      '}',
    ].join('\n')
  }

  /**
   * Statements decoding one MessagePack field value into an existing variable, or null
   * @param field what it holds
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  private static emitValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string {
    const code = DecodeCompiler.emitValueBody(field, value, tag, plan)
    if (code === null) {
      return MessagePackIsland.emitRead(field, value, tag, plan)
    }

    if (field.rules.length === 0) return code

    const ruleParam = `rf_${tag}`
    plan.bind(ruleParam, field)
    return `${code}\nif (${ruleParam}.breach(${value}) !== null) return null`
  }

  /**
   * Unwrapped decode statements for one MessagePack field value, or null
   * @param field what it holds
   * @param value target variable name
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
      DecodeCompiler.table,
      field,
      value,
      tag,
      plan,
    )
  }

  /**
   * Statements decoding a MessagePack map into a Map instance, or null
   * @param field map field definition
   * @param value target variable name
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  private static emitMap(
    field: MapField<unknown, unknown>,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string | null {
    if (
      !(field.key instanceof TextField) &&
      !ChoiceField.is(field.key) &&
      !(field.key instanceof NumberField) &&
      !(field.key instanceof UuidField)
    ) {
      return null
    }

    const keyVar = `mk_${tag}`
    const itemVar = `mv_${tag}`
    let keyStep: string
    if (field.key instanceof UuidField) {
      const keyLines = [
        ShapeReaders.emitReadRawString(keyVar, `${tag}_mk`),
        `if (!Uuid.isValid(${keyVar})) return null`,
        `${keyVar} = Uuid.normalise(${keyVar})`,
      ]
      if (field.key.rules.length > 0) {
        const keyRule = `rkf_${tag}`
        plan.bind(keyRule, field.key)
        keyLines.push(`if (${keyRule}.breach(${keyVar}) !== null) return null`)
      }

      keyStep = keyLines.join('\n')
    } else if (field.key instanceof NumberField) {
      const keyRead = `rk_${tag}`
      plan.bind(keyRead, plan.fields.keyReader(field.key))
      keyStep = [
        ShapeReaders.emitReadRawString(keyVar, `${tag}_mk`),
        `try { ${keyVar} = ${keyRead}(${keyVar}) } catch { return null }`,
      ].join('\n')
    } else {
      keyStep = DecodeCompiler.emitValue(field.key, keyVar, `${tag}_mk`, plan)
    }
    const valStep = DecodeCompiler.emitValue(
      field.value,
      itemVar,
      `${tag}_mv`,
      plan,
    )
    const lines = [
      `if (depth >= ${String(ShapeBytes.deepest)}) return null`,
      'if (at >= end) return null',
      `const mh_${tag} = bytes[at++]`,
      `let mc_${tag}`,
      `if ((mh_${tag} & 0xf0) === 0x80) mc_${tag} = mh_${tag} & 0x0f`,
      `else if (mh_${tag} === 0xde) { if (at + 2 > end) return null; mc_${tag} = (bytes[at] << 8) | bytes[at + 1]; at += 2 }`,
      `else if (mh_${tag} === 0xdf) { if (at + 4 > end) return null; mc_${tag} = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0; at += 4 }`,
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

  /**
   * Statements decoding a nested schema via a reusable helper, or null
   * @param field nested schema field
   * @param value target variable name
   * @param plan compilation state
   */
  private static emitNested(
    field: NestedField<unknown>,
    value: string,
    plan: ShapePlan,
  ): string | null {
    let helper = plan.helperOf(field.type)
    if (helper === undefined) {
      const nestedSchema = field.type.schema
      if (nestedSchema.entries.length > 0xffff) return null

      const helperId = plan.allocateHelperId()
      helper = `rn_${String(helperId)}`
      plan.registerHelper(field.type, helper)

      const nestedMaker = Packet.maker<unknown>(field.type)
      const typeParam = `nt_${String(helperId)}`
      const makerParam = `nm_${String(helperId)}`
      const schemaParam = `ns_${String(helperId)}`
      plan.bind(typeParam, field.type)
      if (nestedMaker !== null) plan.bind(makerParam, nestedMaker)
      if (nestedSchema.rules.length > 0) plan.bind(schemaParam, nestedSchema)

      const count = nestedSchema.entries.length
      const gaps = DecodeCompiler.gaps(nestedSchema)
      const headerCheck =
        gaps > 0
          ? [
              'if (at >= end) return null',
              'const nh = bytes[at++]',
              `let missing = ${String(count)}`,
              'if ((nh & 0xf0) === 0x80) missing -= nh & 0x0f',
              'else if (nh === 0xde) { if (at + 2 > end) return null; missing -= (bytes[at] << 8) | bytes[at + 1]; at += 2 }',
              'else return null',
            ].join('\n')
          : count <= 15
            ? `if (at >= end || bytes[at] !== ${String(0x80 | count)}) return null\nat += 1`
            : `if (at + 3 > end || bytes[at] !== 0xde || bytes[at + 1] !== ${String((count >>> 8) & 0xff)} || bytes[at + 2] !== ${String(count & 0xff)}) return null\nat += 3`
      const nestedSteps: string[] = [
        `if (depth >= ${String(ShapeBytes.deepest)}) return null`,
        headerCheck,
        'depth += 1',
      ]
      const nestedFields: string[] = []
      const nestedArgs: string[] = []
      for (let index = 0; index < count; index++) {
        const entry = nestedSchema.entries[index]
        if (entry === undefined) continue

        const encodedKey = ShapeBytes.encodeName(entry.name)
        const fieldVar = `nv_${String(helperId)}_${String(index)}`
        const step = DecodeCompiler.emitValue(
          entry.field,
          fieldVar,
          `n${String(helperId)}_${String(index)}`,
          plan,
        )
        nestedSteps.push(
          DecodeCompiler.emitEntry(
            entry.field,
            encodedKey,
            fieldVar,
            step,
            'missing',
          ),
        )
        nestedFields.push(`${Compiled.key(entry.name)}: ${fieldVar}`)
        nestedArgs.push(fieldVar)
      }

      if (gaps > 0) nestedSteps.push('if (missing !== 0) return null')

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

      plan.pushHelper(
        [`function ${helper}() {`, ...nestedSteps, '}'].join('\n'),
      )
    }

    return `${value} = ${helper}()\nif (${value} === null) return null`
  }

  /**
   * Statements decoding a discriminated union via a reusable helper, or null
   * @param field discriminated union field
   * @param value target variable name
   * @param plan compilation state
   */
  private static emitDiscriminated(
    field: DiscriminatedField<DiscriminatedVariants>,
    value: string,
    plan: ShapePlan,
  ): string | null {
    let helper = plan.helperOf(field)
    if (helper === undefined) {
      if (!ShapeBytes.tagged(field)) return null

      const tagBytes = ShapeBytes.encodeKey(field.tag)
      if (tagBytes === null) return null

      const helperId = plan.allocateHelperId()
      helper = `rd_${String(helperId)}`
      plan.registerHelper(field, helper)

      const helperSteps: string[] = [
        `if (depth >= ${String(ShapeBytes.deepest)}) return null`,
        'if (at >= end) return null',
        'const dh = bytes[at++]',
        'let dc',
        'if (dh >= 0x81 && dh <= 0x8f) dc = dh & 0x0f',
        'else if (dh === 0xde) { if (at + 2 > end) return null; dc = (bytes[at] << 8) | bytes[at + 1]; at += 2 }',
        'else return null',
        ShapeReaders.emitKeyMatch(tagBytes),
        'if (at >= end) return null',
        'const nh = bytes[at++]',
        'if ((nh & 0xe0) !== 0xa0) return null',
        'const nl = nh & 0x1f',
        'if (at + nl > end) return null',
      ]

      const directMatch = field.entries.length <= 12
      if (!directMatch) {
        helperSteps.push(
          Runtime.isBun
            ? "const dn = nl === 0 ? '' : runtimeBytes.utf8Slice(bytes, at, at + nl)"
            : "const dn = nl === 0 ? '' : nl <= 24 ? Shape.readShortString(bytes, at, nl) : runtimeBytes.utf8Slice(bytes, at, at + nl)",
          'at += nl',
          'switch (dn) {',
        )
      }

      for (
        let variantIndex = 0;
        variantIndex < field.entries.length;
        variantIndex++
      ) {
        const variant = field.entries[variantIndex]
        if (variant === undefined) return null

        const nameBytes = ShapeBytes.encodeKey(variant.name)
        const variantSchema = variant.type.schema
        const variantEntries = variantSchema.entries
        const total = 1 + variantEntries.length
        if (nameBytes === null || total > 0xffff) return null

        const variantMaker = Packet.maker<unknown>(variant.type)
        const typeParam = `rdt_${String(helperId)}_${String(variantIndex)}`
        const makerParam = `rdm_${String(helperId)}_${String(variantIndex)}`
        const schemaParam = `rds_${String(helperId)}_${String(variantIndex)}`
        plan.bind(typeParam, variant.type)
        if (variantMaker !== null) plan.bind(makerParam, variantMaker)
        if (variantSchema.rules.length > 0)
          plan.bind(schemaParam, variantSchema)

        const gaps = DecodeCompiler.gaps(variantSchema)
        const counts = gaps > 0 ? '<=' : '==='
        const variantSteps: string[] = []
        if (gaps > 0) variantSteps.push(`let missing = ${String(total)} - dc`)

        if (directMatch) {
          const rawNameLen = nameBytes.length - 1
          const checks = [
            `dc ${counts} ${String(total)}`,
            `nl === ${String(rawNameLen)}`,
          ]
          for (let byteIndex = 0; byteIndex < rawNameLen; byteIndex++) {
            checks.push(
              `bytes[at + ${String(byteIndex)}] === ${String(nameBytes[byteIndex + 1] ?? 0)}`,
            )
          }

          helperSteps.push(
            `${variantIndex === 0 ? 'if' : 'else if'} (${checks.join(' && ')}) {`,
            `at += ${String(rawNameLen)}`,
            'depth += 1',
          )
        } else {
          helperSteps.push(
            `case ${Compiled.key(variant.name)}: {`,
            `if (!(dc ${counts} ${String(total)})) return null`,
            'depth += 1',
          )
        }

        const variantFields: string[] = []
        const variantArgs: string[] = []
        for (let index = 0; index < variantEntries.length; index++) {
          const entry = variantEntries[index]
          if (entry === undefined) continue

          const encodedKey = ShapeBytes.encodeName(entry.name)
          const fieldVar = `dv_${String(helperId)}_${String(variantIndex)}_${String(index)}`
          const step = DecodeCompiler.emitValue(
            entry.field,
            fieldVar,
            `d${String(helperId)}_${String(variantIndex)}_${String(index)}`,
            plan,
          )
          variantSteps.push(
            DecodeCompiler.emitEntry(
              entry.field,
              encodedKey,
              fieldVar,
              step,
              'missing',
            ),
          )
          variantFields.push(`${Compiled.key(entry.name)}: ${fieldVar}`)
          variantArgs.push(fieldVar)
        }

        if (gaps > 0) variantSteps.push('if (missing !== 0) return null')

        const build =
          variantMaker === null
            ? `${typeParam}.from({ ${variantFields.join(', ')} })`
            : `new ${makerParam}(${variantArgs.join(', ')})`
        if (variantSchema.rules.length > 0) {
          variantSteps.push(
            'depth -= 1',
            `const built = ${build}`,
            `if (${schemaParam}.breach(built) !== null) return null`,
            'return built',
          )
        } else {
          variantSteps.push('depth -= 1', `return ${build}`)
        }

        helperSteps.push(...variantSteps, '}')
      }

      if (!directMatch) {
        helperSteps.push('default: return null', '}')
      } else {
        helperSteps.push('return null')
      }

      plan.pushHelper(
        [`function ${helper}() {`, ...helperSteps, '}'].join('\n'),
      )
    }

    return `${value} = ${helper}()\nif (${value} === null) return null`
  }
}
