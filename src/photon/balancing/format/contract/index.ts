import type { PacketType } from '../../../../dispatch/route/index.ts'
import type { PacketFormat } from '../../../../format/index.ts'
import type { PacketAdapter } from '../../packet/adapter/index.ts'
import type { ParameterReader } from '../reader/index.ts'
import type { ParameterWriter } from '../writer/index.ts'

/**
 * The three kinds of message a format can describe
 */
export const MessageKind = {
  /**
   * Operation a client asks for
   */
  REQUEST: 0,

  /**
   * Answer to an operation
   */
  RESPONSE: 1,

  /**
   * Something a server tells a client
   */
  EVENT: 2,
} as const

/**
 * One of the message kinds
 */
export type MessageKindId = (typeof MessageKind)[keyof typeof MessageKind]

/**
 * How one packet turns into its parameter table and back
 */
export type BalancingFormat<P extends PacketAdapter = PacketAdapter> =
  PacketFormat<P, ParameterReader, ParameterWriter> & {
    /**
     * Whether it's a request, a response or an event
     */
    readonly kind: MessageKindId

    /**
     * Operation or event code
     */
    readonly code: number

    /**
     * Packet class it reads and writes
     */
    readonly type: PacketType<P>
  }
