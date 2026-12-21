import type { FieldType } from '../../../../field/base/index.ts'
import type { TransformField } from '../../../../field/transform/index.ts'
import type { UnionField } from '../../../../field/union/index.ts'
import { Stash } from '../../../stash/index.ts'
import type { TreeFields } from '../../../tree/index.ts'

/**
 * Compiled byte-bound and byte-write plan for one XML field
 */
export type XmlWritePlan = {
  /**
   * Fixed upper-bound byte count
   */
  readonly fixed: number

  /**
   * Statements accumulating variable byte bounds
   */
  readonly bound: string[]

  /**
   * Statements validating and writing field bytes
   */
  readonly write: string[]
}

/**
 * Shared compilation state for a direct XML byte sizer and writer
 * @class
 */
export class XmlWriteState {
  /**
   * Bound function parameter names
   */
  public readonly boundParameters: string[]

  /**
   * Bound function parameter values
   */
  public readonly boundValues: unknown[]

  /**
   * Bound helper declarations for nested schemas
   */
  public readonly boundHelpers: string[]

  /**
   * Write function parameter names
   */
  public readonly writeParameters: string[]

  /**
   * Write function parameter values
   */
  public readonly writeValues: unknown[]

  /**
   * Write helper declarations for nested schemas
   */
  public readonly writeHelpers: string[]

  /**
   * Helper identifier by nested schema class
   */
  private readonly helperIds: Map<unknown, number>

  /**
   * Counter for unique helper names
   */
  private nextHelper: number

  /**
   * Counter for unique static byte chunk names
   */
  private nextChunk: number

  /**
   * Plain writers for values with no byte writer
   */
  public readonly fields: TreeFields

  /**
   * Carries values from the bound to the write
   */
  private readonly stash: Stash

  /**
   * Whether any field uses the stash
   */
  private stashes: boolean

  /**
   * @param writeParameters initial bound write parameter names
   * @param writeValues initial bound write parameter values
   * @param fields plain writers for values with no byte writer
   */
  public constructor(
    writeParameters: string[],
    writeValues: unknown[],
    fields: TreeFields,
  ) {
    this.boundParameters = []
    this.boundValues = []
    this.boundHelpers = []
    this.writeParameters = writeParameters
    this.writeValues = writeValues
    this.writeHelpers = []
    this.helperIds = new Map<unknown, number>()
    this.nextHelper = 0
    this.nextChunk = 0
    this.fields = fields
    this.stash = new Stash()
    this.stashes = false
  }

  /**
   * Binds a value into both functions
   * @param name parameter name
   * @param value what it holds
   */
  public bindBoth(name: string, value: unknown): void {
    this.boundParameters.push(name)
    this.boundValues.push(value)
    this.bindWrite(name, value)
  }

  /**
   * Adds a field's own rules to the end of its write
   * @param field what it holds
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param plan how it's written
   */
  public ruled(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    plan: XmlWritePlan,
  ): XmlWritePlan {
    if (field.rules.length === 0) return plan

    const ruleParam = `rf_${tag}`
    this.bindWrite(ruleParam, field)
    return {
      fixed: plan.fixed,
      bound: plan.bound,
      write: [
        ...plan.write,
        `const rr_${tag} = ${ruleParam}.breach(${value})`,
        `if (rr_${tag} !== null) throw new Failure(rr_${tag})`,
      ],
    }
  }

  /**
   * Encodes a value once and plans around its wire form
   * @param field the transform field
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param emit plans the wire value
   */
  public encoded(
    field: TransformField<unknown, unknown>,
    value: string,
    tag: string,
    emit: (wire: string) => XmlWritePlan,
  ): XmlWritePlan {
    const wire = `tw_${tag}`
    const owner = `tr_${tag}`
    this.boundParameters.push(owner)
    this.boundValues.push(field)
    this.stashes = true

    const inner = emit(wire)
    return {
      fixed: inner.fixed,
      bound: [
        `let ${wire}`,
        `try { ${wire} = ${owner}.encode(${value}) } catch { return -1 }`,
        `stash.push(${wire})`,
        ...inner.bound,
      ],
      write: [`const ${wire} = stash[taken++]`, ...inner.write],
    }
  }

  /**
   * Picks a union member once and plans around its index
   * @param field the union field
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param sizeVar running size in the bound
   * @param plans each member in order
   */
  public picked(
    field: UnionField<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    plans: readonly XmlWritePlan[],
  ): XmlWritePlan {
    const owner = `uo_${tag}`
    this.boundParameters.push(owner)
    this.boundValues.push(field)
    this.stashes = true

    return {
      fixed: 0,
      bound: [
        `const up_${tag} = ${owner}.candidate(${value})`,
        `stash.push(up_${tag})`,
        `switch (up_${tag}) {`,
        ...plans.flatMap((plan: XmlWritePlan, index: number): string[] => [
          `case ${String(index)}: {`,
          `${sizeVar} += ${String(plan.fixed)}`,
          ...plan.bound,
          'break',
          '}',
        ]),
        'default: return -1',
        '}',
      ],
      write: [
        'switch (stash[taken++]) {',
        ...plans.flatMap((plan: XmlWritePlan, index: number): string[] => [
          `case ${String(index)}: {`,
          ...plan.write,
          'break',
          '}',
        ]),
        '}',
      ],
    }
  }

  /**
   * Plans a value that a function turns into text
   * @param print makes the text, or throws
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param sizeVar running size in the bound
   */
  public text(
    print: (value: unknown, depth: number) => string,
    value: string,
    tag: string,
    sizeVar: string,
  ): XmlWritePlan {
    const printParam = `il_${tag}`
    const text = `is_${tag}`
    this.boundParameters.push(printParam)
    this.boundValues.push(print)
    this.stashes = true

    return {
      fixed: 0,
      bound: [
        `let ${text}`,
        `try { ${text} = ${printParam}(${value}, depth) } catch { return -1 }`,
        `stash.push(${text})`,
        `${sizeVar} += 3 * ${text}.length`,
      ],
      write: [
        `const ${text} = stash[taken++]`,
        `if (${text}.length > 0) at += runtimeBytes.utf8Write(target, ${text}, at, 3 * ${text}.length)`,
      ],
    }
  }

  /**
   * Hands the stash to both functions if any field uses it
   * @param boundPreamble lines at the top of the bound
   * @param boundSteps lines of the bound
   * @param writePreamble lines at the top of the write
   */
  public share(
    boundPreamble: string[],
    boundSteps: string[],
    writePreamble: string[],
  ): void {
    if (!this.stashes) return

    this.bindBoth('held', this.stash)
    boundPreamble.push('const stash = []')
    boundSteps.push('held.keep(packet, stash)')
    writePreamble.push(
      'const stash = held.take(packet)',
      'if (stash === null) return -1',
      'let taken = 0',
    )
  }

  /**
   * Binds a named runtime value into the compiled writer closure
   * @param name parameter identifier
   * @param value bound value
   */
  public bindWrite(name: string, value: unknown): void {
    this.writeParameters.push(name)
    this.writeValues.push(value)
  }

  /**
   * Helper identifier already registered for a nested schema, or undefined
   * @param type nested schema class
   */
  public helperIdFor(type: unknown): number | undefined {
    return this.helperIds.get(type)
  }

  /**
   * Allocates a helper identifier for a nested schema class
   * @param type nested schema class
   */
  public allocateHelper(type: unknown): number {
    const id = this.nextHelper++
    this.helperIds.set(type, id)
    return id
  }

  /**
   * Appends a nested schema bound helper declaration
   * @param source function declaration source
   */
  public addBoundHelper(source: string): void {
    this.boundHelpers.push(source)
  }

  /**
   * Appends a nested schema write helper declaration
   * @param source function declaration source
   */
  public addWriteHelper(source: string): void {
    this.writeHelpers.push(source)
  }

  /**
   * Statements writing a constant byte slice into target at at, binding large chunks
   * @param chunk constant bytes
   */
  public emitStaticLiteral(chunk: Uint8Array): string[] {
    const chunkName = `c${String(this.nextChunk++)}`
    if (chunk.length > 24) {
      this.bindWrite(chunkName, chunk)
    }

    return XmlWriteState.emitStaticBytes(chunk, chunkName)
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
}
