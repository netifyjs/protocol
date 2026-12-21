import type { FieldType } from '../../../../field/base/index.ts'
import type { TreeRead, TreeWrite } from '../../../tree/index.ts'
import { MessagePackReader } from '../../reader/index.ts'
import { MessagePackWriter } from '../../writer/index.ts'
import type { ShapePlan } from '../plan/index.ts'

/**
 * Reads and writes one value through the general codec inside compiled code
 * @class
 */
export class MessagePackIsland {
  /**
   * Unpacks any value
   */
  private static readonly unpacker: MessagePackReader = new MessagePackReader()

  /**
   * Packs any value
   */
  private static readonly packer: MessagePackWriter = new MessagePackWriter()

  /**
   * Index just past the last value read
   */
  public at: number

  /**
   * Turns a plain value into what the packet holds
   */
  private readonly read: TreeRead

  /**
   * @param read turns a plain value into what the packet holds
   */
  private constructor(read: TreeRead) {
    this.at = -1
    this.read = read
  }

  /**
   * Statements reading a value
   * @param field what it holds
   * @param value local variable to receive it
   * @param tag suffix for helper variables
   * @param plan compilation state
   */
  public static emitRead(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    plan: ShapePlan,
  ): string {
    const owner = `il_${tag}`
    plan.bind(owner, new MessagePackIsland(plan.fields.reader(field)))

    return [
      `${value} = ${owner}.take(bytes, at, end, depth)`,
      `if (${owner}.at < 0) return null`,
      `at = ${owner}.at`,
    ].join('\n')
  }

  /**
   * Statements packing a value ahead of time and adding up its size
   * @param field what it holds
   * @param value local variable holding it
   * @param tag suffix for helper variables
   * @param sizeVar running size in the bound
   * @param plan compilation state
   */
  public static emitBound(
    field: FieldType<unknown>,
    value: string,
    tag: string,
    sizeVar: string,
    plan: ShapePlan,
  ): string[] {
    const owner = `il_${tag}`
    const packed = `ib_${tag}`
    plan.bind(owner, MessagePackIsland.writer(plan.fields.writer(field)))
    plan.stashes = true

    return [
      `const ${packed} = ${owner}(${value})`,
      `if (${packed} === null) return -1`,
      `stash.push(${packed})`,
      `${sizeVar} += ${packed}.length`,
    ]
  }

  /**
   * Statements copying a value packed ahead of time
   * @param tag suffix for helper variables
   */
  public static emitWrite(tag: string): string {
    const packed = `ib_${tag}`
    return [
      `const ${packed} = stash[taken++]`,
      `target.set(${packed}, at)`,
      `at += ${packed}.length`,
    ].join('\n')
  }

  /**
   * Reads one value and notes where it ended
   * @param bytes backing array
   * @param start first byte of the value
   * @param end index just past the packet
   * @param depth lists and maps it sits in
   */
  public take(
    bytes: Uint8Array,
    start: number,
    end: number,
    depth: number,
  ): unknown {
    try {
      const unpacker = MessagePackIsland.unpacker
      const raw = unpacker.readOne(bytes, start, end, depth)
      const past = unpacker.position
      const value = this.read(raw)
      this.at = past
      return value
    } catch {
      this.at = -1
      return null
    }
  }

  /**
   * Turns a value into bytes, or null
   * @param write turns what the packet holds into a plain value
   */
  private static writer(
    write: TreeWrite,
  ): (value: unknown) => Uint8Array | null {
    return (value: unknown): Uint8Array | null => {
      try {
        return MessagePackIsland.packer.write(write(value)).slice()
      } catch {
        return null
      }
    }
  }
}
