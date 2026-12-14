import type { Role } from '../../protocol/index.ts'
import type { SchemaType } from '../../schema/index.ts'

/**
 * Registration record passed from a protocol to build descriptions
 */
export type RegisteredPacket = {
  /**
   * Numeric opcode or wire name
   */
  readonly id: number | string

  /**
   * Packet class carrying the schema
   */
  readonly type: SchemaType<object>

  /**
   * Direction the packet travels
   */
  readonly sender: Role | null
}
