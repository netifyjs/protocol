import type { Role } from '../../protocol/index.ts'
import type { SchemaDescription } from '../schema/index.ts'

/**
 * Introspection metadata for one registered packet
 */
export type PacketDescription = {
  /**
   * Numeric opcode on binary protocols or wire name on named protocols
   */
  readonly id: number | string

  /**
   * Numeric opcode on binary protocols
   */
  readonly opcode?: number

  /**
   * Wire name on named protocols
   */
  readonly name?: string

  /**
   * Packet class name
   */
  readonly type: string

  /**
   * End allowed to send the packet, or null
   */
  readonly sender: Role | null

  /**
   * Schema fields in wire order
   */
  readonly fields: SchemaDescription
}
