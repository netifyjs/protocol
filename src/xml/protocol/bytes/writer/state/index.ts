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
   * @param writeParameters initial bound write parameter names
   * @param writeValues initial bound write parameter values
   */
  public constructor(writeParameters: string[], writeValues: unknown[]) {
    this.boundParameters = []
    this.boundValues = []
    this.boundHelpers = []
    this.writeParameters = writeParameters
    this.writeValues = writeValues
    this.writeHelpers = []
    this.helperIds = new Map<unknown, number>()
    this.nextHelper = 0
    this.nextChunk = 0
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
