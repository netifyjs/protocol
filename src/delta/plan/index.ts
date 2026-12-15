import { DecoderError, EncoderError } from '@netifyjs/netify'

import type { Read } from '../../binary/shape/read/index.ts'
import type { Write } from '../../binary/shape/write/index.ts'
import { Compiled } from '../../compiled/index.ts'
import type { SchemaEntry } from '../../schema/index.ts'
import type { DeltaApplier } from '../applier/index.ts'
import type { FieldEqual } from '../comparator/index.ts'
import type { DeltaDiffer } from '../differ/index.ts'
import type { PacketMaker } from '../maker/index.ts'
import type { DeltaMerger } from '../merger/index.ts'

/**
 * Compiles positional fast-path applier, differ and merger functions for packets
 * @class
 */
export class DeltaPlan {
  /**
   * Non-float primitive field kinds safe for strict inequality checks
   */
  private static readonly strictEqualKinds: ReadonlySet<string> =
    new Set<string>([
      'int8',
      'uint8',
      'int16',
      'uint16',
      'int32',
      'uint32',
      'varint',
      'varuint',
      'int64',
      'uint64',
      'boolean',
      'string',
      'choice',
      'uuid',
    ])

  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compiles an unrolled diff encoder over schema fields, or null
   * @param entries schema entries in wire order
   * @param comparators field equality comparators in schema order
   * @param writes compiled field writers in schema order
   */
  public static differ<P>(
    entries: readonly SchemaEntry[],
    comparators: readonly FieldEqual[],
    writes: readonly Write[],
  ): DeltaDiffer<P> | null {
    const parameters: string[] = ['Failure']
    const values: unknown[] = [EncoderError]
    const steps: string[] = ['let mask = 0']

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      const comparator = comparators[index]
      const write = writes[index]
      if (
        entry === undefined ||
        comparator === undefined ||
        write === undefined
      ) {
        continue
      }

      const key = Compiled.key(entry.name)
      const previousName = `p${String(index)}`
      const nextName = `n${String(index)}`
      const writeName = `w${String(index)}`
      const fieldName = `f${String(index)}`
      const reasonName = `r${String(index)}`
      const bit = String(1 << index)

      parameters.push(writeName, fieldName)
      values.push(write, entry.field)

      let condition: string
      if (comparator === Object.is) {
        condition = DeltaPlan.strictEqualKinds.has(entry.field.kind)
          ? `${previousName} !== ${nextName}`
          : `!Object.is(${previousName}, ${nextName})`
      } else {
        const equalName = `e${String(index)}`
        parameters.push(equalName)
        values.push(comparator)
        condition = `!${equalName}(${previousName}, ${nextName})`
      }

      steps.push(
        `const ${previousName} = previous[${key}]`,
        `const ${nextName} = next[${key}]`,
        `if (${condition}) {`,
        `mask |= ${bit}`,
        `${writeName}(${nextName}, writer)`,
        '} else if (!trustedPrevious) {',
        `const ${reasonName} = ${fieldName}.refusal(${nextName})`,
        `if (${reasonName} !== null) throw new Failure(${reasonName})`,
        '}',
      )
    }

    steps.push('return mask >>> 0')

    return Compiled.tryBuild<DeltaDiffer<P>>(
      parameters,
      values,
      `return function diffDelta(previous, next, trustedPrevious, writer) {\n${steps.join('\n')}\n}`,
    )
  }

  /**
   * Compiles a positional sparse patch applier for a plain packet subclass, or null
   * @param entries schema entries in wire order
   * @param maker positional packet constructor
   * @param reads compiled field readers in schema order
   */
  public static applier<P>(
    entries: readonly SchemaEntry[],
    maker: PacketMaker<P>,
    reads: readonly Read[],
  ): DeltaApplier<P> | null {
    const parameters: string[] = ['make', 'Failure']
    const values: unknown[] = [maker, DecoderError]
    const steps: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      const read = reads[index]
      if (entry === undefined || read === undefined) continue

      const valueName = `v${String(index)}`
      const readName = `r${String(index)}`
      const bit = String(1 << index)
      const key = Compiled.key(entry.name)

      parameters.push(readName)
      values.push(read)
      steps.push(
        `const ${valueName} = (mask & (${bit})) !== 0 ? ${readName}(reader) : base[${key}]`,
      )
      args.push(valueName)
    }

    steps.push(
      "if (reader.remaining !== 0) throw new Failure('Packet has bytes left over')",
      `return new make(${args.join(', ')})`,
    )

    return Compiled.tryBuild<DeltaApplier<P>>(
      parameters,
      values,
      `return function applyDelta(base, mask, reader) {\n${steps.join('\n')}\n}`,
    )
  }

  /**
   * Compiles a positional partial overlay builder for a plain packet subclass, or null
   * @param entries schema entries in wire order
   * @param maker positional packet constructor
   */
  public static merger<P>(
    entries: readonly SchemaEntry[],
    maker: PacketMaker<P>,
  ): DeltaMerger<P> | null {
    const steps: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const patchName = `c${String(index)}`
      const valueName = `v${String(index)}`
      const key = Compiled.key(entry.name)
      steps.push(
        `const ${patchName} = hasOwn(changes, ${key}) ? changes[${key}] : undefined`,
        `const ${valueName} = ${patchName} !== undefined ? ${patchName} : base[${key}]`,
      )
      args.push(valueName)
    }

    steps.push(`return new make(${args.join(', ')})`)

    return Compiled.tryBuild<DeltaMerger<P>>(
      ['make', 'hasOwn'],
      [maker, Object.hasOwn],
      `return function mergeDelta(base, changes) {\n${steps.join('\n')}\n}`,
    )
  }
}
