import type { FieldType } from '../../field/base/index.ts'
import type { Role } from '../../protocol/index.ts'
import type { Schema } from '../../schema/index.ts'
import { JsonSchemaBuilder } from '../builder/index.ts'
import type { FieldDescription } from '../field/index.ts'
import { FieldDescriber } from '../fields/index.ts'
import type { ProtocolFormat } from '../format/index.ts'
import { TypeName } from '../name/index.ts'
import type { JsonSchemaObject } from '../object/index.ts'
import type { PacketDescription } from '../packet/index.ts'
import type { ProtocolDescription } from '../protocol/index.ts'
import type { RegisteredPacket } from '../registered/index.ts'
import type { SchemaDescription } from '../schema/index.ts'

/**
 * Turns packet schemas and protocols into structured descriptions and JSON Schema
 * @class
 */
export class SchemaDescriber {
  /**
   * Only static builders
   */
  private constructor() {
    return
  }

  /**
   * Describes every field in a schema
   * @param schema packet schema to inspect
   * @param seen schemas currently being walked
   */
  public static describeSchema(
    schema: Schema,
    seen: Set<Schema> = new Set<Schema>(),
  ): SchemaDescription {
    return FieldDescriber.describeSchema(schema, seen)
  }

  /**
   * Describes one field and any fields nested inside it
   * @param field field definition to inspect
   * @param seen schemas currently being walked
   */
  public static describeField(
    field: FieldType<unknown>,
    seen: Set<Schema> = new Set<Schema>(),
  ): FieldDescription {
    return FieldDescriber.describeField(field, seen)
  }

  /**
   * Converts a packet schema into a standard JSON Schema object
   * @param schema packet schema to export
   */
  public static toJsonSchema(schema: Schema): JsonSchemaObject {
    return JsonSchemaBuilder.build(schema)
  }

  /**
   * Builds a protocol description from metadata and registered packets
   * @param format wire format name
   * @param role end the protocol speaks for
   * @param maxFrameLength maximum frame body size
   * @param handshake whether version handshake is enabled
   * @param sharded whether shard handoff is enabled
   * @param rpc whether RPC is enabled
   * @param packets registered packet records
   */
  public static describeProtocol(
    format: ProtocolFormat,
    role: Role,
    maxFrameLength: number,
    handshake: boolean,
    sharded: boolean,
    rpc: boolean,
    packets: readonly RegisteredPacket[],
  ): ProtocolDescription {
    return {
      /**
       * Wire format name
       */
      format,
      /**
       * Protocol role
       */
      role,
      /**
       * Maximum frame body size
       */
      maxFrameLength,
      /**
       * Version handshake flag
       */
      handshake,
      /**
       * Shard handoff flag
       */
      sharded,
      /**
       * RPC flag
       */
      rpc,
      /**
       * Registered packets
       */
      packets: packets.map((entry: RegisteredPacket): PacketDescription => {
        const fields = FieldDescriber.describeSchema(entry.type.schema)
        const type = TypeName.of(entry.type)
        return typeof entry.id === 'number'
          ? {
              /**
               * Numeric identifier
               */
              id: entry.id,
              /**
               * Binary wire opcode
               */
              opcode: entry.id,
              /**
               * Packet class name
               */
              type,
              /**
               * Packet direction
               */
              sender: entry.sender,
              /**
               * Schema fields
               */
              fields,
            }
          : {
              /**
               * Wire name identifier
               */
              id: entry.id,
              /**
               * Packet wire name
               */
              name: entry.id,
              /**
               * Packet class name
               */
              type,
              /**
               * Packet direction
               */
              sender: entry.sender,
              /**
               * Schema fields
               */
              fields,
            }
      }),
    }
  }
}
