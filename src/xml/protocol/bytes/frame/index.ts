import type { FieldType } from '../../../../field/base/index.ts'
import { CustomField } from '../../../../field/custom/index.ts'
import { FallbackField } from '../../../../field/fallback/index.ts'
import { OptionalField } from '../../../../field/optional/index.ts'
import { TransformField } from '../../../../field/transform/index.ts'
import { XmlShape } from '../../../shape/index.ts'
import { XmlScanner } from '../../scanner/index.ts'

/**
 * The tags around one value
 * @class
 */
export class XmlFrame {
  /**
   * An entry of a list, set or tuple
   */
  public static readonly item: XmlFrame = new XmlFrame('item', '', '')

  /**
   * The value of a map entry, after its key
   */
  public static readonly pair: XmlFrame = new XmlFrame(
    'item',
    '</item>',
    '</item>',
  )

  /**
   * Element name
   */
  public readonly name: string

  /**
   * Everything in front of the value
   */
  public readonly open: Uint8Array

  /**
   * Everything behind the value
   */
  public readonly close: Uint8Array

  /**
   * The whole lot for null
   */
  public readonly nothing: Uint8Array

  /**
   * Text in front of the element
   */
  public readonly before: Uint8Array

  /**
   * Text behind the element
   */
  public readonly after: Uint8Array

  /**
   * @param name element name
   * @param before text in front of the element
   * @param after text behind the element
   */
  private constructor(name: string, before: string, after: string) {
    const encoder = XmlScanner.textEncoder
    this.name = name
    this.before = encoder.encode(before)
    this.after = encoder.encode(after)
    this.open = encoder.encode(`${before}<${name}>`)
    this.close = encoder.encode(`</${name}>${after}`)
    this.nothing = encoder.encode(`${before}${XmlShape.nothing(name)}${after}`)
  }

  /**
   * Tags with nothing around them
   * @param name element name
   */
  public static of(name: string): XmlFrame {
    return new XmlFrame(name, '', '')
  }

  /**
   * Whether a field's element can stand for null
   * @param field what it holds
   */
  public static nullable(field: FieldType<unknown>): boolean {
    if (FallbackField.is(field) || TransformField.is(field)) {
      return XmlFrame.nullable(field.inner)
    }

    return field instanceof OptionalField || field instanceof CustomField
  }
}
