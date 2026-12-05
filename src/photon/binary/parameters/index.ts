import type { PhotonValue } from '../value/index.ts'

/**
 * The parameters of a request, response or event, each under a byte key
 * @class
 */
export class ParameterTable {
  /**
   * Parameter codes in the order they were first set
   */
  private readonly codes: number[]

  /**
   * The value of each code, in step with the codes
   */
  private readonly held: PhotonValue[]

  /**
   * Starts empty
   */
  private constructor() {
    this.codes = []
    this.held = []
  }

  /**
   * An empty table
   */
  public static of(): ParameterTable {
    return new ParameterTable()
  }

  /**
   * How many parameters it holds
   */
  public get size(): number {
    return this.codes.length
  }

  /**
   * Sets a parameter
   * @param code parameter code from 0 to 255
   * @param value typed value
   */
  public set(code: number, value: PhotonValue): this {
    if (!Number.isInteger(code) || code < 0 || code > 255) {
      throw new RangeError('Parameter code is out of range')
    }

    const at = this.codes.indexOf(code)
    if (at >= 0) {
      this.held[at] = value
      return this
    }

    this.codes.push(code)
    this.held.push(value)

    return this
  }

  /**
   * A parameter's value, or null
   * @param code parameter code
   */
  public get(code: number): PhotonValue | null {
    const at = this.codes.indexOf(code)

    return at < 0 ? null : (this.held[at] ?? null)
  }

  /**
   * Whether a parameter is set
   * @param code parameter code
   */
  public has(code: number): boolean {
    return this.codes.includes(code)
  }

  /**
   * Removes a parameter and says whether it was there
   * @param code parameter code
   */
  public delete(code: number): boolean {
    const at = this.codes.indexOf(code)
    if (at < 0) return false

    this.codes.splice(at, 1)
    this.held.splice(at, 1)

    return true
  }

  /**
   * The parameter code at a position, or null
   * @param position how many parameters were set before it
   */
  public codeAt(position: number): number | null {
    return this.codes[position] ?? null
  }

  /**
   * The value at a position, or null
   * @param position how many parameters were set before it
   */
  public valueAt(position: number): PhotonValue | null {
    return this.held[position] ?? null
  }

  /**
   * Every parameter code with its value, in order
   */
  public *entries(): IterableIterator<[number, PhotonValue]> {
    for (const [at, code] of this.codes.entries()) {
      const value = this.held[at]
      if (value !== undefined) yield [code, value]
    }
  }
}
