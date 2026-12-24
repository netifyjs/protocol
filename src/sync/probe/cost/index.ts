import type { ProbedCost } from '../report/index.ts'

/**
 * Bytes one class of entities took
 * @class
 */
export class KindCost {
  /**
   * Number of the class
   */
  private readonly kind: number

  /**
   * Bytes of each field in wire order
   */
  private readonly fields: number[]

  /**
   * Bytes in all
   */
  private bytes: number

  /**
   * Times one came into view
   */
  private enters: number

  /**
   * Times one changed in view
   */
  private updates: number

  /**
   * @param kind number of the class
   * @param fields how many fields it has
   */
  public constructor(kind: number, fields: number) {
    this.kind = kind
    this.fields = new Array<number>(fields).fill(0)
    this.bytes = 0
    this.enters = 0
    this.updates = 0
  }

  /**
   * Counts one field
   * @param index place in wire order
   * @param bytes what it took
   */
  public field(index: number, bytes: number): void {
    this.fields[index] = (this.fields[index] ?? 0) + bytes
  }

  /**
   * Counts an entity coming into view
   * @param bytes what it took
   */
  public enter(bytes: number): void {
    this.bytes += bytes
    this.enters += 1
  }

  /**
   * Counts a change
   * @param bytes what it took
   */
  public update(bytes: number): void {
    this.bytes += bytes
    this.updates += 1
  }

  /**
   * Its share of a second
   * @param scale what to multiply counts by
   */
  public report(scale: number): ProbedCost {
    return {
      kind: this.kind,
      bytes: this.bytes * scale,
      fields: this.fields.map((bytes: number): number => bytes * scale),
      enters: this.enters * scale,
      updates: this.updates * scale,
    }
  }
}
