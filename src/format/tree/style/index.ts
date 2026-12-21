import type { UnknownFields } from '../unknown/index.ts'

/**
 * How leaves look in a format's plain values
 */
export type TreeStyle = {
  /**
   * Every leaf is a string, like XML text, and unions carry a tag
   */
  readonly text: boolean

  /**
   * 64 bit numbers stay bigints instead of decimal strings
   */
  readonly bigints: boolean

  /**
   * Bytes stay bytes the format already copied, instead of base64
   */
  readonly bytes: boolean

  /**
   * Policy for undeclared keys during decode, reject by default
   */
  readonly unknownFields?: UnknownFields
}
