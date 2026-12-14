import type { PacketReader } from '../../../binary/reader/index.ts'
import type { PacketWriter } from '../../../binary/writer/index.ts'

/**
 * How a custom field is read, written and checked
 */
export type CustomOptions<T> = {
  /**
   * Why a value isn't fit, or null
   * @param value what a packet holds or a peer sent
   */
  readonly refusal: (value: unknown) => string | null

  /**
   * Reads it off a binary wire
   * @param reader positioned at the field
   */
  readonly read?: (reader: PacketReader) => T

  /**
   * Puts it on a binary wire
   * @param value what to write
   * @param writer where it goes
   */
  readonly write?: (value: T, writer: PacketWriter) => void

  /**
   * Turns what a text wire carried into the value
   * @param raw a string, number, list or plain object
   */
  readonly parse?: (raw: unknown) => T

  /**
   * Turns the value into something a text wire can carry
   * @param value what to send
   */
  readonly serialize?: (value: T) => unknown
}
