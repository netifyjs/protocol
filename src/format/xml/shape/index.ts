import {
  DecoderError,
  EncoderError,
  type RuntimeXmlElement,
  type RuntimeXmlValue,
} from '@netifyjs/netify'

import type { FieldType } from '../../../field/base/index.ts'
import type {
  DiscriminatedField,
  DiscriminatedVariants,
} from '../../../field/discriminated/index.ts'
import type { FallbackField } from '../../../field/fallback/index.ts'
import { type FamilyTable, FieldFamily } from '../../../field/family/index.ts'
import type { FlagsField } from '../../../field/flags/index.ts'
import type { ListField } from '../../../field/list/index.ts'
import type { MapField } from '../../../field/map/index.ts'
import type { NestedField } from '../../../field/nested/index.ts'
import type { OptionalField } from '../../../field/optional/index.ts'
import type { SetField } from '../../../field/set/index.ts'
import type { TransformField } from '../../../field/transform/index.ts'
import type { TupleField } from '../../../field/tuple/index.ts'
import type { UnionField } from '../../../field/union/index.ts'
import type { SchemaType } from '../../../schema/index.ts'
import { TreeTag } from '../../tree/tag/index.ts'

/**
 * Turns an element's compact value into a plain value
 */
type Convert = (value: RuntimeXmlValue) => unknown

/**
 * A packet's schema turned into steps between XML elements and plain values
 * @class
 */
export class XmlShape {
  /**
   * An element's text, refusing child elements and attributes
   * @param value the field's element
   */
  public static readonly text = (value: RuntimeXmlValue): string => {
    if (typeof value === 'string') return value
    if (XmlShape.isList(value)) throw new DecoderError('Field is invalid')

    for (const key in value) {
      if (key.startsWith('@')) throw new DecoderError('Attribute is unknown')
    }

    throw new DecoderError('Field is invalid')
  }

  /**
   * Throws the right error for stray attributes, text or fields
   * @param element the parsed element
   */
  public static rejectExtra(element: RuntimeXmlElement): never {
    for (const key in element) {
      if (key.startsWith('@')) throw new DecoderError('Attribute is unknown')
      if (key === '#text') throw new DecoderError('Text is unexpected')
    }

    throw new DecoderError('Field is unknown')
  }

  /**
   * Throws the right error for a missing required field
   * @param element the parsed element
   */
  public static rejectMissing(element: RuntimeXmlElement): never {
    for (const key in element) {
      if (key.startsWith('@')) throw new DecoderError('Attribute is unknown')
      if (key === '#text') throw new DecoderError('Text is unexpected')
    }

    throw new DecoderError('Field is missing')
  }

  /**
   * Non-negative base-10 integer without leading zeros, or NaN
   * @param value element text
   */
  public static unsigned(value: string): number {
    const length = value.length
    if (length === 0 || length > 15) return Number.NaN

    const first = value.charCodeAt(0) - 48
    if (first < 0 || first > 9) return Number.NaN
    if (length === 1) return first
    if (first === 0) return Number.NaN

    let total = first
    for (let index = 1; index < length; index++) {
      const digit = value.charCodeAt(index) - 48
      if (digit < 0 || digit > 9) return Number.NaN

      total = total * 10 + digit
    }

    return total
  }

  /**
   * An element with nothing inside
   */
  private static readonly empty: RuntimeXmlElement = {}

  /**
   * Deepest nested packet allowed
   */
  private static readonly deepest: number = 256

  /**
   * Active nested packet depth
   */
  private static depth = 0

  /**
   * Names an element can have
   */
  private static readonly naming: RegExp = /^[A-Za-z_][\w.-]*$/

  /**
   * Text with nothing to escape and nothing XML 1.0 refuses
   */
  public static readonly plain: RegExp =
    /^[\t\u0020-\u0025\u0027-\u003b\u003d\u003f-\ud7ff\ue000-\ufffd]*$/

  /**
   * Characters XML 1.0 can't carry
   */
  private static readonly forbidden: RegExp =
    /* eslint-disable-next-line no-control-regex */
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

  /**
   * Each field's converter by element name
   */
  private readonly fields: Map<string, Convert>

  /**
   * Families held as text
   */
  private static readonly held = (): Convert => XmlShape.text

  /**
   * How every family is lifted out of its element
   */
  private static readonly table: FamilyTable<
    [Map<unknown, XmlShape>],
    Convert
  > = {
    number: XmlShape.held,
    quantized: XmlShape.held,
    bigint: XmlShape.held,
    boolean: XmlShape.held,
    text: XmlShape.held,
    bytes: XmlShape.held,
    uuid: XmlShape.held,
    flags: (field: FlagsField<string>): Convert => {
      const allowed = new Set<string>()
      for (const name of field.names) {
        if (!XmlShape.valid(name)) throw new Error('Flag name is invalid')
        allowed.add(name)
      }

      return (value: RuntimeXmlValue): Record<string, string> => {
        const children = XmlShape.children(value)
        const out: Record<string, string> = {}

        for (const name in children) {
          if (!allowed.has(name)) throw new DecoderError('Field is unknown')

          const child = children[name]
          if (child === undefined || Array.isArray(child)) {
            throw new DecoderError('Field is repeated')
          }

          out[name] = XmlShape.text(child)
        }

        return out
      }
    },
    date: XmlShape.held,
    choice: XmlShape.held,
    literal: XmlShape.held,
    list: (
      field: ListField<unknown>,
      known: Map<unknown, XmlShape>,
    ): Convert => {
      const item = XmlShape.converter(field.item, known)
      return (value: RuntimeXmlValue): unknown[] =>
        XmlShape.items(value, 'List is invalid').map(item)
    },
    set: (field: SetField<unknown>, known: Map<unknown, XmlShape>): Convert => {
      const item = XmlShape.converter(field.item, known)
      return (value: RuntimeXmlValue): unknown[] =>
        XmlShape.items(value, 'Set is invalid').map(item)
    },
    tuple: (
      field: TupleField<readonly unknown[]>,
      known: Map<unknown, XmlShape>,
    ): Convert => {
      const items = field.items.map((item: FieldType<unknown>): Convert =>
        XmlShape.converter(item, known),
      )
      return (value: RuntimeXmlValue): unknown[] => {
        const children = XmlShape.items(value, 'Tuple is invalid')
        if (children.length !== items.length) {
          throw new DecoderError('Tuple is invalid')
        }

        return children.map((child: RuntimeXmlValue, index: number): unknown =>
          items[index]?.(child),
        )
      }
    },
    map: (
      field: MapField<unknown, unknown>,
      known: Map<unknown, XmlShape>,
    ): Convert => XmlShape.mapConverter(field, known),
    union: (
      field: UnionField<unknown>,
      known: Map<unknown, XmlShape>,
    ): Convert => {
      const members = field.members.map((member: FieldType<unknown>): Convert =>
        XmlShape.converter(member, known),
      )
      return (value: RuntimeXmlValue): TreeTag => {
        const children = XmlShape.children(value)
        const [name, extra] = Object.keys(children)
        const index = name === undefined ? -1 : XmlShape.tagIndex(name)
        const member = members[index]
        const child = name === undefined ? undefined : children[name]
        if (
          extra !== undefined ||
          member === undefined ||
          child === undefined ||
          Array.isArray(child)
        ) {
          throw new DecoderError('Union is invalid')
        }

        return TreeTag.of(index, member(child))
      }
    },
    discriminated: (
      field: DiscriminatedField<DiscriminatedVariants>,
      known: Map<unknown, XmlShape>,
    ): Convert => {
      if (!XmlShape.valid(field.tag)) throw new Error('Tag name is invalid')

      const shapes = new Map<string, XmlShape>()
      for (const entry of field.entries) {
        shapes.set(entry.name, XmlShape.of(entry.type, known))
      }

      const tag = field.tag
      return (value: RuntimeXmlValue): Record<string, unknown> => {
        const children = XmlShape.children(value)
        const rawTag = Object.hasOwn(children, tag) ? children[tag] : undefined
        if (rawTag === undefined) {
          throw new DecoderError('Variant is unknown')
        }

        if (Array.isArray(rawTag)) {
          throw new DecoderError('Field is repeated')
        }

        const tagName = XmlShape.text(rawTag)
        const shape = shapes.get(tagName)
        if (shape === undefined) throw new DecoderError('Variant is unknown')
        if (XmlShape.depth >= XmlShape.deepest) {
          throw new DecoderError('Packet is too deep')
        }

        XmlShape.depth += 1
        try {
          const out = shape.read(children, tag)
          out[tag] = tagName
          return out
        } finally {
          XmlShape.depth -= 1
        }
      }
    },
    optional: (
      field: OptionalField<unknown>,
      known: Map<unknown, XmlShape>,
    ): Convert => XmlShape.nullable(XmlShape.converter(field.inner, known)),
    nested: (
      field: NestedField<unknown>,
      known: Map<unknown, XmlShape>,
    ): Convert => {
      const shape = XmlShape.of(field.type, known)
      return (value: RuntimeXmlValue): unknown => {
        if (XmlShape.depth >= XmlShape.deepest) {
          throw new DecoderError('Packet is too deep')
        }

        XmlShape.depth += 1
        try {
          return shape.read(value)
        } finally {
          XmlShape.depth -= 1
        }
      }
    },
    json: XmlShape.held,
    transform: (
      field: TransformField<unknown, unknown>,
      known: Map<unknown, XmlShape>,
    ): Convert => XmlShape.converter(field.inner, known),
    fallback: (
      field: FallbackField<unknown>,
      known: Map<unknown, XmlShape>,
    ): Convert => XmlShape.converter(field.inner, known),
    custom: (): Convert => XmlShape.nullable(XmlShape.text),
  }

  /**
   * @param fields each field's converter by element name
   */
  private constructor(fields: Map<string, Convert>) {
    this.fields = fields
  }

  /**
   * Compiles a packet class and every packet nested in it
   * @param type the packet class
   * @param known shapes compiled so far, for packets that hold themselves
   */
  public static of(
    type: SchemaType<unknown>,
    known: Map<unknown, XmlShape> = new Map<unknown, XmlShape>(),
  ): XmlShape {
    const found = known.get(type)
    if (found !== undefined) return found

    const fields = new Map<string, Convert>()
    const shape = new XmlShape(fields)
    known.set(type, shape)

    for (const entry of type.schema.entries) {
      if (!XmlShape.valid(entry.name)) throw new Error('Field name is invalid')
      fields.set(entry.name, XmlShape.converter(entry.field, known))
    }

    return shape
  }

  /**
   * Whether a name works as an element name
   * @param name a packet or field name
   */
  public static valid(name: string): boolean {
    return XmlShape.naming.test(name) && !name.toLowerCase().startsWith('xml')
  }

  /**
   * An element that stands for null
   * @param name the element's name
   */
  public static nothing(name: string): string {
    return `<${name} nil="true"></${name}>`
  }

  /**
   * A plain value tree as elements
   * @param name the element's name
   * @param value text, null, a number, a list or a plain object
   * @param depth current nesting level
   */
  public static write(name: string, value: unknown, depth = 0): string {
    if (typeof value === 'string') {
      return `<${name}>${XmlShape.escape(value)}</${name}>`
    }

    if (value === null || value === undefined) return XmlShape.nothing(name)
    if (
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      typeof value === 'bigint'
    ) {
      return `<${name}>${String(value)}</${name}>`
    }

    if (depth >= XmlShape.deepest) {
      throw new EncoderError('Value is too deep')
    }

    const next = depth + 1
    let inner = ''
    if (value instanceof TreeTag) {
      inner = XmlShape.write(`_${String(value.index)}`, value.value, next)
    } else if (Array.isArray(value)) {
      for (const item of value as unknown[]) {
        inner += XmlShape.write('item', item, next)
      }
    } else {
      const record = value as Record<string, unknown>
      for (const key in record) {
        if (!Object.hasOwn(record, key)) continue

        inner += XmlShape.write(key, record[key], next)
      }
    }

    return `<${name}>${inner}</${name}>`
  }

  /**
   * Reads a packet element into a plain object
   * @param value the packet's element
   * @param skip child element name handled by the caller, or null
   */
  public read(
    value: RuntimeXmlValue,
    skip: string | null = null,
  ): Record<string, unknown> {
    const children = XmlShape.children(value)
    const raw: Record<string, unknown> = {}

    for (const name in children) {
      if (name === skip) continue

      const convert = this.fields.get(name)
      const child = children[name]
      if (convert === undefined) throw new DecoderError('Field is unknown')
      if (child === undefined || Array.isArray(child)) {
        throw new DecoderError('Field is repeated')
      }

      raw[name] = convert(child)
    }

    return raw
  }

  /**
   * An element's child elements by name, refusing stray text and attributes
   * @param value any element
   */
  private static children(value: RuntimeXmlValue): RuntimeXmlElement {
    if (typeof value === 'string') {
      if (value.trim().length > 0) throw new DecoderError('Text is unexpected')

      return XmlShape.empty
    }

    if (XmlShape.isList(value)) throw new DecoderError('Field is invalid')

    for (const key in value) {
      if (key.startsWith('@')) throw new DecoderError('Attribute is unknown')
      if (key === '#text') throw new DecoderError('Text is unexpected')
    }

    return value
  }

  /**
   * Reads null elements as null
   * @param convert handles the rest
   */
  private static nullable(convert: Convert): Convert {
    return (value: RuntimeXmlValue): unknown =>
      XmlShape.isNothing(value) ? null : convert(value)
  }

  /**
   * Whether an element stands for null
   * @param value the field's element
   */
  private static isNothing(value: RuntimeXmlValue): boolean {
    if (typeof value === 'string' || XmlShape.isList(value)) return false

    return value['@nil'] === 'true' && Object.keys(value).length === 1
  }

  /**
   * How a field's element turns into a plain value
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static converter(
    field: FieldType<unknown>,
    known: Map<unknown, XmlShape>,
  ): Convert {
    return FieldFamily.run<[Map<unknown, XmlShape>], Convert>(
      XmlShape.table,
      field,
      known,
    )
  }

  /**
   * Reads a map's entries as key and value pairs
   * @param field what it holds
   * @param known shapes compiled so far
   */
  private static mapConverter(
    field: MapField<unknown, unknown>,
    known: Map<unknown, XmlShape>,
  ): Convert {
    const value = XmlShape.converter(field.value, known)

    return (element: RuntimeXmlValue): unknown[][] =>
      XmlShape.items(element, 'Map is invalid').map(
        (entry: RuntimeXmlValue): unknown[] => {
          const pair = XmlShape.items(entry, 'Map is invalid')
          const [key, item] = pair
          if (pair.length !== 2 || key === undefined || item === undefined) {
            throw new DecoderError('Map is invalid')
          }

          return [XmlShape.text(key), value(item)]
        },
      )
  }

  /**
   * An element's item children in order, refusing any other child
   * @param value any element
   * @param reason what to say about anything else
   */
  private static items(
    value: RuntimeXmlValue,
    reason: string,
  ): readonly RuntimeXmlValue[] {
    const children = XmlShape.children(value)
    for (const key in children) {
      if (key !== 'item') throw new DecoderError(reason)
    }

    const items = children['item']
    if (items === undefined) return []

    return XmlShape.isList(items) ? items : [items]
  }

  /**
   * Whether a parsed XML value is a repeated list
   * @param value parsed XML value
   */
  private static isList(
    value: RuntimeXmlValue,
  ): value is readonly RuntimeXmlValue[] {
    return Array.isArray(value)
  }

  /**
   * The member index a union's tag names, or -1
   * @param name the tag element's name
   */
  private static tagIndex(name: string): number {
    const found = /^_(0|[1-9]\d{0,2})$/.exec(name)
    return found === null ? -1 : Number(found[1])
  }

  /**
   * Text made safe inside an element, keeping line breaks off the wire
   * @param value what the field holds
   */
  public static escape(value: string): string {
    if (XmlShape.plain.test(value)) return value
    if (XmlShape.forbidden.test(value)) {
      throw new EncoderError('Text has characters XML cannot hold')
    }

    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('\r', '&#13;')
      .replaceAll('\n', '&#10;')
  }
}
