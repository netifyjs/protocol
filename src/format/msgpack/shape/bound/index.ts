import { Compiled } from '../../../../compiled/index.ts'
import type { FieldType } from '../../../../field/base/index.ts'
import type { BytesField } from '../../../../field/bytes/index.ts'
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
import type { FlagsField } from '../../../../field/flags/index.ts'
import type { ListField } from '../../../../field/list/index.ts'
import {
  LiteralField,
  type LiteralValue,
} from '../../../../field/literal/index.ts'
import type { MapField } from '../../../../field/map/index.ts'
import type { NestedField } from '../../../../field/nested/index.ts'
import { NumberField } from '../../../../field/number/index.ts'
import type { OptionalField } from '../../../../field/optional/index.ts'
import type { SetField } from '../../../../field/set/index.ts'
import type { TextField } from '../../../../field/text/index.ts'
import type { TransformField } from '../../../../field/transform/index.ts'
import type { TupleField } from '../../../../field/tuple/index.ts'
import { UuidField } from '../../../../field/uuid/index.ts'
import type { SchemaType } from '../../../../schema/index.ts'
import type { Stash } from '../../../stash/index.ts'
import type { TreeFields } from '../../../tree/index.ts'
import { TreeRepeats } from '../../../tree/repeats/index.ts'
import { MessagePackWriter } from '../../writer/index.ts'
import { ShapeBytes } from '../bytes/index.ts'
import { MessagePackIsland } from '../island/index.ts'
import { ShapePlan } from '../plan/index.ts'
import { ShapeWriters } from '../writers/index.ts'

/**
 * Most bytes a packet's MessagePack body takes, or -1
 */
type Bound = (packet: object) => number

/**
 * Fixed bytes plus dynamic statements for bounding one field
 */
type BoundStep = {
  /**
   * Guaranteed fixed upper bound in bytes
   */
  readonly fixed: number

  /**
   * Dynamic size accumulation statements
   */
  readonly steps: string[]
}

/**
 * Compiles upper-bound MessagePack byte sizers for schemas
 * @class
 */
export class BoundCompiler {
  /**
   * Families left to an island
   */
  private static readonly none = (): null => null

  /**
   * How every family is sized
   */
  private static readonly table: FamilyTable<
    [string, string, string, ShapePlan],
    BoundStep | null
  > = {
    number: (field: NumberField): BoundStep | null => {
      const bytes =
        !field.whole || field.kind === 'varint' || field.kind === 'varuint'
          ? 9
          : 5
      return { fixed: bytes, steps: [] }
    },
    quantized: (): BoundStep | null => ({ fixed: 9, steps: [] }),
    bigint: (): BoundStep | null => ({ fixed: 9, steps: [] }),
    boolean: (): BoundStep | null => ({ fixed: 1, steps: [] }),
    text: (
      field: TextField,
      value: string,
      tag: string,
      sizeVar: string,
    ): BoundStep | null => ({
      fixed: 5,
      steps: [
        `if (typeof ${value} !== 'string') return -1`,
        `${sizeVar} += 3 * ${value}.length`,
      ],
    }),
    bytes: (
      field: BytesField,
      value: string,
      tag: string,
      sizeVar: string,
    ): BoundStep | null => ({
      fixed: 5,
      steps: [
        `if (!(${value} instanceof Uint8Array)) return -1`,
        `${sizeVar} += ${value}.length`,
      ],
    }),
    uuid: (): BoundStep | null => ({ fixed: 18, steps: [] }),
    flags: (field: FlagsField<string>): BoundStep | null => ({
      fixed: field.width + 1,
      steps: [],
    }),
    date: (): BoundStep | null => ({ fixed: 9, steps: [] }),
    choice: (field: ChoiceField<string>): BoundStep | null => {
      let maxLength = 0
      for (const name of field.names) {
        const length = Buffer.byteLength(name)
        if (length > maxLength) maxLength = length
      }

      return { fixed: 5 + maxLength, steps: [] }
    },
    literal: (field: LiteralField<LiteralValue>): BoundStep | null => {
      const encoded = new MessagePackWriter().write(field.value)
      return { fixed: encoded.length, steps: [] }
    },
    list: (
      field: ListField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      plan: ShapePlan,
    ): BoundStep | null => {
      const itemVar = `li_${tag}`
      const inner = BoundCompiler.emitValue(
        field.item,
        itemVar,
        `${tag}_l`,
        sizeVar,
        plan,
      )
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
    },
    set: (
      field: SetField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      plan: ShapePlan,
    ): BoundStep | null => {
      const itemVar = `si_${tag}`
      const inner = BoundCompiler.emitValue(
        field.item,
        itemVar,
        `${tag}_s`,
        sizeVar,
        plan,
      )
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
    },
    tuple: (
      field: TupleField<readonly unknown[]>,
      value: string,
      tag: string,
      sizeVar: string,
      plan: ShapePlan,
    ): BoundStep | null => {
      let fixed = 5
      const steps: string[] = [
        `if (!Array.isArray(${value}) || ${value}.length !== ${String(field.items.length)}) return -1`,
      ]
      for (let index = 0; index < field.items.length; index++) {
        const item = field.items[index]
        if (item === undefined) continue

        const itemVar = `ti_${tag}_${String(index)}`
        const inner = BoundCompiler.emitValue(
          item,
          itemVar,
          `${tag}_t${String(index)}`,
          sizeVar,
          plan,
        )
        fixed += inner.fixed
        if (inner.steps.length > 0) {
          steps.push(
            `const ${itemVar} = ${value}[${String(index)}]`,
            ...inner.steps,
          )
        }
      }

      return { fixed, steps }
    },
    map: (
      field: MapField<unknown, unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      plan: ShapePlan,
    ): BoundStep | null => {
      if (!ShapeWriters.keyed(field.key)) return null

      const keyVar = `mk_${tag}`
      const itemVar = `mv_${tag}`
      const keyFixed = BoundCompiler.mapKeyFixed(field.key)
      const valStep = BoundCompiler.emitValue(
        field.value,
        itemVar,
        `${tag}_mv`,
        sizeVar,
        plan,
      )
      if (keyFixed !== null && valStep.steps.length === 0) {
        return {
          fixed: 5,
          steps: [
            `if (!(${value} instanceof Map)) return -1`,
            `${sizeVar} += ${value}.size * ${String(keyFixed + valStep.fixed)}`,
          ],
        }
      }

      if (keyFixed !== null) {
        return {
          fixed: 5,
          steps: [
            `if (!(${value} instanceof Map)) return -1`,
            `${sizeVar} += ${value}.size * ${String(keyFixed + valStep.fixed)}`,
            `for (const ${itemVar} of ${value}.values()) {`,
            ...valStep.steps,
            '}',
          ],
        }
      }

      if (valStep.steps.length === 0) {
        return {
          fixed: 5,
          steps: [
            `if (!(${value} instanceof Map)) return -1`,
            `${sizeVar} += ${value}.size * ${String(5 + valStep.fixed)}`,
            `for (const ${keyVar} of ${value}.keys()) {`,
            `if (typeof ${keyVar} !== 'string') return -1`,
            `${sizeVar} += 3 * ${keyVar}.length`,
            '}',
          ],
        }
      }

      return {
        fixed: 5,
        steps: [
          `if (!(${value} instanceof Map)) return -1`,
          `${sizeVar} += ${value}.size * ${String(5 + valStep.fixed)}`,
          `for (const [${keyVar}, ${itemVar}] of ${value}) {`,
          `if (typeof ${keyVar} !== 'string') return -1`,
          `${sizeVar} += 3 * ${keyVar}.length`,
          ...valStep.steps,
          '}',
        ],
      }
    },
    union: BoundCompiler.none,
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      value: string,
      tag: string,
      sizeVar: string,
      plan: ShapePlan,
    ): BoundStep | null =>
      BoundCompiler.emitDiscriminated(field, value, tag, sizeVar, plan),
    optional: (
      field: OptionalField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      plan: ShapePlan,
    ): BoundStep | null => {
      const inner = BoundCompiler.emitValue(
        field.inner,
        value,
        `${tag}_o`,
        sizeVar,
        plan,
      )
      return {
        fixed: 0,
        steps: [
          `if (${value} === null) { ${sizeVar} += 1 } else {`,
          `${sizeVar} += ${String(inner.fixed)}`,
          ...inner.steps,
          '}',
        ],
      }
    },
    nested: (
      field: NestedField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      plan: ShapePlan,
    ): BoundStep | null =>
      BoundCompiler.emitNested(field, value, tag, sizeVar, plan),
    json: BoundCompiler.none,
    transform: (
      field: TransformField<unknown, unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      plan: ShapePlan,
    ): BoundStep | null =>
      BoundCompiler.emitTransform(field, value, tag, sizeVar, plan),
    fallback: (
      field: FallbackField<unknown>,
      value: string,
      tag: string,
      sizeVar: string,
      plan: ShapePlan,
    ): BoundStep | null =>
      BoundCompiler.emitValue(field.inner, value, `${tag}_d`, sizeVar, plan),
    custom: BoundCompiler.none,
  }

  /**
   * Compiles the upper-bound body sizer, returns a fixed byte bound, or null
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
  ): Bound | number {
    let fixed = head.length
    for (let index = 1; index < keyBytes.length; index++) {
      fixed += keyBytes[index]?.length ?? 0
    }

    const plan = new ShapePlan(fields)
    const steps: string[] = []
    const entries = type.schema.entries

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      const step = BoundCompiler.emitValue(
        entry.field,
        valueName,
        String(index),
        'size',
        plan,
      )
      fixed += step.fixed
      if (step.steps.length > 0) {
        steps.push(`const ${valueName} = packet[${Compiled.key(entry.name)}]`)
        steps.push(...step.steps)
      }
    }

    if (steps.length === 0) return fixed

    const preamble =
      plan.helpers.length > 0
        ? [`let size = ${String(fixed)}`, 'let depth = 0', ...plan.helpers]
        : [`let size = ${String(fixed)}`]
    if (plan.stashes) {
      plan.bind('held', stash)
      preamble.push('const stash = []')
      steps.push('held.keep(packet, stash)')
    }

    return Compiled.build<Bound>(
      plan.parameters,
      plan.values,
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
   * Constant byte upper bound for a fixed-size map key field, or null
   * @param field the map key field
   */
  private static mapKeyFixed(field: FieldType<unknown>): number | null {
    if (field instanceof NumberField) return 29
    if (field instanceof UuidField) return 38

    if (ChoiceField.is(field)) {
      let maxLength = 0
      for (const name of field.names) {
        const length = Buffer.byteLength(name)
        if (length > maxLength) maxLength = length
      }

      return 5 + maxLength
    }

    if (field instanceof LiteralField) {
      return 5 + Buffer.byteLength(String(field.value))
    }

    return null
  }

  /**
   * Statements bounding one MessagePack field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name
   * @param plan compilation state
   */
  private static emitValue(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    plan: ShapePlan,
  ): BoundStep {
    const step = BoundCompiler.emitBody(field, value, tag, sizeVar, plan)
    if (step !== null) return step

    return {
      fixed: 0,
      steps: MessagePackIsland.emitBound(field, value, tag, sizeVar, plan),
    }
  }

  /**
   * Statements bounding one MessagePack field value, or null
   * @param field what it holds
   * @param value local variable holding the value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name
   * @param plan compilation state
   */
  private static emitBody(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    plan: ShapePlan,
  ): BoundStep | null {
    if (TreeRepeats.whole(field)) return null

    return FieldFamily.run<
      [string, string, string, ShapePlan],
      BoundStep | null
    >(BoundCompiler.table, field, value, tag, sizeVar, plan)
  }

  /**
   * Steps encoding a value and adding up its wire form
   * @param field the transform field
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param sizeVar running size in the bound
   * @param plan compilation state
   */
  private static emitTransform(
    field: TransformField<unknown, unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    plan: ShapePlan,
  ): BoundStep {
    const wire = `tw_${tag}`
    const owner = `tr_${tag}`
    plan.bind(owner, field)
    plan.stashes = true

    const inner = BoundCompiler.emitValue(
      field.inner,
      wire,
      `${tag}_w`,
      sizeVar,
      plan,
    )
    return {
      fixed: inner.fixed,
      steps: [
        `let ${wire}`,
        `try { ${wire} = ${owner}.encode(${value}) } catch { return -1 }`,
        `stash.push(${wire})`,
        ...inner.steps,
      ],
    }
  }

  /**
   * Statements bounding a nested schema value via a reusable helper, or null
   * @param field nested schema field
   * @param value local variable holding the nested value
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name
   * @param plan compilation state
   */
  private static emitNested(
    field: NestedField<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    plan: ShapePlan,
  ): BoundStep | null {
    let helper = plan.helperOf(field.type)
    if (helper === undefined) {
      const nestedSchema = field.type.schema
      if (nestedSchema.entries.length > 0xffff) return null

      const helperId = plan.allocateHelperId()
      helper = `bn_${String(helperId)}`
      plan.registerHelper(field.type, helper)

      let nestedFixed = nestedSchema.entries.length <= 15 ? 1 : 3
      const nestedSteps: string[] = [
        "if (typeof packet !== 'object' || packet === null) return -1",
        `if (depth >= ${String(ShapeBytes.deepest)}) return -1`,
        'depth += 1',
      ]
      for (let index = 0; index < nestedSchema.entries.length; index++) {
        const entry = nestedSchema.entries[index]
        if (entry === undefined) continue

        const encodedKey = ShapeBytes.encodeName(entry.name)
        nestedFixed += encodedKey.length
        const subVar = `nv_${String(helperId)}_${String(index)}`
        const step = BoundCompiler.emitValue(
          entry.field,
          subVar,
          `n${String(helperId)}_${String(index)}`,
          'local',
          plan,
        )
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
      plan.pushHelper(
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

  /**
   * Statements bounding a discriminated union value via a reusable helper, or null
   * @param field discriminated union field
   * @param value local variable holding the variant instance
   * @param tag suffix for helper variables
   * @param sizeVar accumulator variable name
   * @param plan compilation state
   */
  private static emitDiscriminated(
    field: DiscriminatedField<DiscriminatedVariants>,
    value: string,
    tag: string,
    sizeVar: string,
    plan: ShapePlan,
  ): BoundStep | null {
    let helper = plan.helperOf(field)
    if (helper === undefined) {
      const tagBytes = ShapeBytes.tagBytes(field)
      if (tagBytes === null) return null

      const helperId = plan.allocateHelperId()
      helper = `bd_${String(helperId)}`
      plan.registerHelper(field, helper)

      const helperSteps: string[] = [
        "if (typeof packet !== 'object' || packet === null) return -1",
        `if (depth >= ${String(ShapeBytes.deepest)}) return -1`,
        'depth += 1',
        'let local = 0',
        'switch (packet.constructor) {',
      ]
      for (
        let variantIndex = 0;
        variantIndex < field.entries.length;
        variantIndex++
      ) {
        const variant = field.entries[variantIndex]
        if (variant === undefined) return null

        const nameBytes = ShapeBytes.encodeKey(variant.name)
        const variantEntries = variant.type.schema.entries
        const total = 1 + variantEntries.length
        if (nameBytes === null) return null

        const typeParam = `bdt_${String(helperId)}_${String(variantIndex)}`
        plan.bind(typeParam, variant.type)

        let variantFixed =
          (total <= 15 ? 1 : 3) + tagBytes.length + nameBytes.length
        const variantSteps: string[] = []
        for (let index = 0; index < variantEntries.length; index++) {
          const entry = variantEntries[index]
          if (entry === undefined) continue

          const encodedKey = ShapeBytes.encodeName(entry.name)
          variantFixed += encodedKey.length
          const subVar = `dv_${String(helperId)}_${String(variantIndex)}_${String(index)}`
          const step = BoundCompiler.emitValue(
            entry.field,
            subVar,
            `d${String(helperId)}_${String(variantIndex)}_${String(index)}`,
            'local',
            plan,
          )
          variantFixed += step.fixed
          if (step.steps.length > 0) {
            variantSteps.push(
              `const ${subVar} = packet[${Compiled.key(entry.name)}]`,
              ...step.steps,
            )
          }
        }

        helperSteps.push(
          `case ${typeParam}: {`,
          `local = ${String(variantFixed)}`,
          ...variantSteps,
          'break',
          '}',
        )
      }

      helperSteps.push('default: return -1', '}', 'depth -= 1', 'return local')
      plan.pushHelper(
        [`function ${helper}(packet) {`, ...helperSteps, '}'].join('\n'),
      )
    }

    return {
      fixed: 0,
      steps: [
        `const db_${tag} = ${helper}(${value})`,
        `if (db_${tag} < 0) return -1`,
        `${sizeVar} += db_${tag}`,
      ],
    }
  }
}
