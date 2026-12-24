import type { FieldType } from '../../field/base/index.ts'
import type { Protocol } from '../../protocol/index.ts'
import type { EntityKind } from '../../sync/kind/index.ts'
import type { EntityDescription } from '../entity/index.ts'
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
   * @param protocol protocol being described
   * @param packets registered packet records
   */
  public static describeProtocol(
    format: ProtocolFormat,
    protocol: Protocol,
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
      role: protocol.role,
      /**
       * Maximum frame body size
       */
      maxFrameLength: protocol.largestFrame,
      /**
       * Version handshake flag
       */
      handshake: protocol.handshake !== null,
      /**
       * Shard handoff flag
       */
      sharded: protocol.handoff !== null,
      /**
       * RPC flag
       */
      rpc: protocol.calls !== null,
      /**
       * Resume flag
       */
      resumable: protocol.resume !== null,
      /**
       * Entity classes
       */
      entities: (protocol.entities?.all ?? []).map(
        (kind: EntityKind): EntityDescription => ({
          /**
           * Number on the wire
           */
          number: kind.number,
          /**
           * Entity class name
           */
          type: TypeName.of(kind.type),
          /**
           * Schema fields
           */
          fields: FieldDescriber.describeSchema(kind.type.schema),
        }),
      ),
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
