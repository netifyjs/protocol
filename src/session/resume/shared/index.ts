import type { PacketCodec } from '../../../protocol/codec/index.ts'
import type { ResumeData } from '../log/index.ts'

/**
 * One packet for many sessions, encoded once
 */
export type SharedPayload = {
  /**
   * The packet, or null for bare bytes
   */
  readonly packet: object | null

  /**
   * The encoded packet
   */
  readonly bytes: Uint8Array

  /**
   * The packet framed for a codec, or null
   * @param codec codec of the connection
   */
  raw(codec: PacketCodec): ResumeData | null
}
