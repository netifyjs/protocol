import { DecoderError } from '@netifyjs/netify'

import { Compiled } from '../../compiled/index.ts'
import type { SchemaEntry } from '../../schema/index.ts'
import type { DeltaApplier } from '../applier/index.ts'
import type { PacketMaker } from '../maker/index.ts'
import type { DeltaMerger } from '../merger/index.ts'

/**
 * Compiles positional fast-path applier and merger functions for plain packets
 * @class
 */
export class DeltaPlan {
  /**
   * Static helper only
   */
  private constructor() {
    return
  }

  /**
   * Compiles a positional sparse patch applier for a plain packet subclass, or null
   * @param entries schema entries in wire order
   * @param maker positional packet constructor
   */
  public static applier<P>(
    entries: readonly SchemaEntry[],
    maker: PacketMaker<P>,
  ): DeltaApplier<P> | null {
    const steps: string[] = []
    const args: string[] = []

    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const valueName = `v${String(index)}`
      const bit = String(1 << index)
      const key = Compiled.key(entry.name)
      steps.push(
        `const ${valueName} = (mask & (${bit})) !== 0 ? shape.readField(${String(index)}, reader) : base[${key}]`,
      )
      args.push(valueName)
    }

    steps.push(
      "if (reader.remaining !== 0) throw new Failure('Packet has bytes left over')",
      `return new make(${args.join(', ')})`,
    )

    return Compiled.tryBuild<DeltaApplier<P>>(
      ['make', 'Failure'],
      [maker, DecoderError],
      `return function applyDelta(base, mask, shape, reader) {\n${steps.join('\n')}\n}`,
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
