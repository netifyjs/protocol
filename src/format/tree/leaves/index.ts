import { DecoderError, EncoderError } from '@netifyjs/netify/errors'

import { DateField } from '../../../field/date/index.ts'
import type { FlagsField } from '../../../field/flags/index.ts'
import { JsonField } from '../../../field/json/index.ts'
import type { TreeNode } from '../node/index.ts'
import type { TreeRead } from '../read/index.ts'
import type { TreeStyle } from '../style/index.ts'
import type { TreeWrite } from '../write/index.ts'

/**
 * Scalar conversions, plain-object guards, depth tracking and leaf codecs
 * @class
 */
export class TreeLeaves {
  /**
   * Plain numbers in JSON's grammar
   */
  private static readonly decimal: RegExp =
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/

  /**
   * Plain whole numbers that fit 64 bits
   */
  private static readonly whole: RegExp = /^-?\d{1,20}$/

  /**
   * Deepest nested packet allowed
   */
  private static readonly deepest: number = 256

  /**
   * Active nested packet depth during decode
   */
  private static depth = 0

  /**
   * Active nested packet depth during encode
   */
  private static writeDepth = 0

  /**
   * Hands a value on untouched for the field's rules to judge
   * @param raw what the wire carried
   */
  public static readonly same: TreeRead = (raw: unknown): unknown => raw

  /**
   * Writes a leaf as text
   * @param value what the field holds
   */
  public static readonly print: TreeWrite = (value: unknown): string =>
    String(value)

  /**
   * A number, or a small bigint some MessagePack encoders send
   * @param raw what the wire carried
   */
  public static readonly number: TreeRead = (raw: unknown): unknown => {
    if (typeof raw !== 'bigint') return raw
    if (raw > BigInt(Number.MAX_SAFE_INTEGER)) return raw
    if (raw < BigInt(Number.MIN_SAFE_INTEGER)) return raw

    return Number(raw)
  }

  /**
   * A number written out as decimal text
   * @param raw what the wire carried
   */
  public static readonly decimalText: TreeRead = (raw: unknown): unknown => {
    if (typeof raw !== 'string' || !TreeLeaves.decimal.test(raw)) return raw

    return Number(raw)
  }

  /**
   * A 64 bit number written out as whole decimal text
   * @param raw what the wire carried
   */
  public static readonly wholeText: TreeRead = (raw: unknown): unknown => {
    if (typeof raw !== 'string' || !TreeLeaves.whole.test(raw)) return raw

    return BigInt(raw)
  }

  /**
   * A 64 bit number, as a bigint, a safe whole number or decimal text
   * @param raw what the wire carried
   */
  public static readonly bigint: TreeRead = (raw: unknown): unknown => {
    if (typeof raw === 'number' && Number.isSafeInteger(raw)) {
      return BigInt(raw)
    }

    return TreeLeaves.wholeText(raw)
  }

  /**
   * A flag written out as text
   * @param raw what the wire carried
   */
  public static readonly flagText: TreeRead = (raw: unknown): unknown => {
    if (raw === 'true' || raw === '1') return true
    if (raw === 'false' || raw === '0') return false

    return raw
  }

  /**
   * Whether a value is a plain object a format handed back
   * @param raw anything parsed off the wire
   */
  public static plain(raw: unknown): raw is Record<string, unknown> {
    if (typeof raw !== 'object' || raw === null) return false

    const prototype: unknown = Object.getPrototypeOf(raw)
    return prototype === Object.prototype || prototype === null
  }

  /**
   * Reads a nested shape within the allowed nesting limit
   * @param shape compiled nested shape
   * @param raw plain value off the wire
   */
  public static readNested(shape: TreeNode, raw: unknown): unknown {
    if (TreeLeaves.depth >= TreeLeaves.deepest) {
      throw new DecoderError('Packet is too deep')
    }

    TreeLeaves.depth += 1
    try {
      return shape.read(raw)
    } finally {
      TreeLeaves.depth -= 1
    }
  }

  /**
   * Reads a plain nested shape within the allowed nesting limit
   * @param shape compiled nested shape
   * @param raw verified plain object off the wire
   * @param skip key the format uses itself
   */
  public static readNestedPlain(
    shape: TreeNode,
    raw: Readonly<Record<string, unknown>>,
    skip: string,
  ): unknown {
    if (TreeLeaves.depth >= TreeLeaves.deepest) {
      throw new DecoderError('Packet is too deep')
    }

    TreeLeaves.depth += 1
    try {
      return shape.readPlain(raw, skip)
    } finally {
      TreeLeaves.depth -= 1
    }
  }

  /**
   * Writes a nested packet into a fresh plain object within the nesting limit
   * @param shape compiled nested shape
   * @param value packet instance being written
   */
  public static writeNested(
    shape: TreeNode,
    value: object,
  ): Record<string, unknown> {
    if (TreeLeaves.writeDepth >= TreeLeaves.deepest) {
      throw new EncoderError('Value is too deep')
    }

    TreeLeaves.writeDepth += 1
    try {
      const target: Record<string, unknown> = {}

      shape.write(value, target)
      return target
    } finally {
      TreeLeaves.writeDepth -= 1
    }
  }

  /**
   * Writes a discriminated packet with its tag into a fresh plain object
   * @param shape compiled variant shape
   * @param value packet instance being written
   * @param tag discriminator field name
   * @param name discriminator variant name
   */
  public static writeTagged(
    shape: TreeNode,
    value: object,
    tag: string,
    name: string,
  ): Record<string, unknown> {
    if (TreeLeaves.writeDepth >= TreeLeaves.deepest) {
      throw new EncoderError('Value is too deep')
    }

    TreeLeaves.writeDepth += 1
    try {
      const target: Record<string, unknown> = { [tag]: name }

      shape.write(value, target)
      return target
    } finally {
      TreeLeaves.writeDepth -= 1
    }
  }

  /**
   * Builds a reader for JSON held as text, enforcing depth and unique keys
   * @param depth deepest nesting allowed
   */
  public static jsonReader(depth: number): TreeRead {
    return (raw: unknown): unknown => {
      if (typeof raw !== 'string') return raw

      JsonField.scan(raw, depth, 'Value is too deep')
      try {
        return JSON.parse(raw)
      } catch (cause) {
        throw new DecoderError('Field is invalid', { cause })
      }
    }
  }

  /**
   * Reads a flag map from a bitmask, plain boolean object or text map
   * @param field the flags field
   * @param style how leaves look
   */
  public static flagsReader(
    field: FlagsField<string>,
    style: TreeStyle,
  ): TreeRead {
    if (style.bytes && !style.text) {
      return (raw: unknown): unknown => {
        const numeric = TreeLeaves.number(raw)
        if (typeof numeric !== 'number' || !field.acceptsMask(numeric)) {
          throw new DecoderError('Flags are invalid')
        }

        return field.unpack(numeric)
      }
    }

    if (!style.text) {
      return (raw: unknown): unknown => {
        const mask = field.pack(raw)
        if (mask < 0) throw new DecoderError('Flags are invalid')

        return field.unpack(mask)
      }
    }

    const names = field.names
    const count = names.length
    return (raw: unknown): unknown => {
      if (!TreeLeaves.plain(raw) || Object.keys(raw).length !== count) {
        throw new DecoderError('Flags are invalid')
      }

      let mask = 0
      for (let index = 0; index < count; index++) {
        const name = names[index]
        if (name === undefined || !Object.hasOwn(raw, name)) {
          throw new DecoderError('Flags are invalid')
        }

        const parsed = TreeLeaves.flagText(raw[name])
        if (typeof parsed !== 'boolean') {
          throw new DecoderError('Flags are invalid')
        }

        if (parsed) mask = (mask | ((1 << index) >>> 0)) >>> 0
      }

      return field.unpack(mask)
    }
  }

  /**
   * Writes a flag map as a bitmask, plain boolean object or text map
   * @param field the flags field
   * @param style how leaves look
   * @param validate whether extra rules run
   */
  public static flagsWriter(
    field: FlagsField<string>,
    style: TreeStyle,
    validate: boolean,
  ): TreeWrite {
    const names = field.names
    const hasRules = validate && field.rules.length > 0

    if (style.bytes && !style.text) {
      return (value: unknown): number => {
        const mask = field.pack(value)
        if (mask < 0) throw new EncoderError('Flags are invalid')

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        return mask
      }
    }

    if (style.text) {
      return (value: unknown): Record<string, string> => {
        const mask = field.pack(value)
        if (mask < 0) throw new EncoderError('Flags are invalid')

        if (hasRules) {
          const reason = field.breach(value)
          if (reason !== null) throw new EncoderError(reason)
        }

        const target: Record<string, string> = {}
        for (let index = 0; index < names.length; index++) {
          const name = names[index]
          if (name === undefined) continue

          const bit = (1 << index) >>> 0
          target[name] = (mask & bit) !== 0 ? 'true' : 'false'
        }

        return target
      }
    }

    return (value: unknown): unknown => {
      const mask = field.pack(value)
      if (mask < 0) throw new EncoderError('Flags are invalid')

      if (hasRules) {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      }

      return field.unpack(mask)
    }
  }

  /**
   * Reads a date from epoch milliseconds or strict ISO 8601 text
   * @param field the date field
   * @param style how leaves look
   */
  public static dateReader(field: DateField, style: TreeStyle): TreeRead {
    const minMs = field.minMs
    const maxMs = field.maxMs

    if (style.bytes && !style.text) {
      return (raw: unknown): Date => {
        const numeric = TreeLeaves.number(raw)
        if (typeof numeric !== 'number' || !Number.isSafeInteger(numeric)) {
          throw new DecoderError('Date is invalid')
        }

        if (numeric < minMs || numeric > maxMs) {
          throw new DecoderError('Date is out of range')
        }

        return new Date(numeric)
      }
    }

    return (raw: unknown): Date => {
      if (typeof raw !== 'string') throw new DecoderError('Date is invalid')

      const parsed = DateField.parseIso(raw)
      if (parsed === null) throw new DecoderError('Date is invalid')

      const ms = parsed.getTime()
      if (ms < minMs || ms > maxMs) {
        throw new DecoderError('Date is out of range')
      }

      return parsed
    }
  }
}
