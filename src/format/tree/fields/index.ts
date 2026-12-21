import type { FieldType } from '../../../field/base/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import type { TreeNode } from '../node/index.ts'
import type { TreeRead } from '../read/index.ts'
import { TreeReader } from '../reader/index.ts'
import { TreeShape } from '../shape/index.ts'
import type { TreeStyle } from '../style/index.ts'
import type { TreeWrite } from '../write/index.ts'
import { TreeWriter } from '../writer/index.ts'

/**
 * Reads and writes single fields as plain values
 * @class
 */
export class TreeFields {
  /**
   * How values look on the wire
   */
  private readonly style: TreeStyle

  /**
   * Shapes compiled so far
   */
  private readonly shapes: Map<unknown, TreeShape<unknown>>

  /**
   * @param style how values look on the wire
   * @param shapes compiled so far, shared with the protocol
   */
  public constructor(
    style: TreeStyle,
    shapes: Map<unknown, TreeShape<unknown>> = new Map<
      unknown,
      TreeShape<unknown>
    >(),
  ) {
    this.style = style
    this.shapes = shapes
  }

  /**
   * Turns a plain value into what the packet holds
   * @param field what it holds
   */
  public reader(field: FieldType<unknown>): TreeRead {
    return TreeReader.read(field, this.style, this.resolve)
  }

  /**
   * Turns what the packet holds into a plain value
   * @param field what it holds
   */
  public writer(field: FieldType<unknown>): TreeWrite {
    return TreeWriter.write(field, this.style, this.resolve)
  }

  /**
   * Turns the text of a map key into what the packet holds
   * @param field what the keys hold
   */
  public keyReader(field: FieldType<unknown>): TreeRead {
    return TreeReader.read(field, { ...this.style, text: true }, this.resolve)
  }

  /**
   * Shape of a nested packet
   * @param type the packet class
   * @param style how its values look on the wire
   */
  private readonly resolve = (
    type: SchemaType<unknown>,
    style: TreeStyle,
  ): TreeNode => TreeShape.of<unknown>(type, style, this.shapes)
}
