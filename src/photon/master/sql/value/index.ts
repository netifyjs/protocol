/* eslint-disable @typescript-eslint/no-extraneous-class */
import { DotNetType } from '../../../balancing/dotnet/index.ts'
import { Kind } from '../../../binary/kind/index.ts'
import type { Shape } from '../../../binary/shape/index.ts'
import type { PhotonValue } from '../../../binary/value/index.ts'

/**
 * A value the way SQLite stores it
 */
export type SqlValue = bigint | number | string | Uint8Array | null

/**
 * Turns room properties into what System.Data.SQLite binds for them
 * @class
 */
export class SqlValues {
  /**
   * Namespace of the server's own value types
   */
  private static readonly SERVER: string = 'Photon.SocketServer'

  /**
   * A room property as a column value
   * @param value what the room holds, or null
   */
  public static of(value: PhotonValue | null): SqlValue {
    if (value === null) return null

    switch (value.kind) {
      case Kind.NULL:
        return null
      case Kind.BOOL:
        return value.data === true ? 1n : 0n
      case Kind.BYTE:
      case Kind.SHORT:
      case Kind.INT:
        return BigInt(value.data as number)
      case Kind.LONG:
        return value.data as bigint
      case Kind.FLOAT:
        return Math.fround(value.data as number)
      case Kind.DOUBLE:
        return value.data as number
      case Kind.STRING:
        return value.data as string
      case Kind.BYTES:
        return value.data as Uint8Array
      default:
        return SqlValues.named(value.shape)
    }
  }

  /**
   * What .NET prints for an object of a type
   * @param shape exact type of a value
   */
  private static named(shape: Shape): string {
    switch (shape.kind) {
      case Kind.ARRAY:
        return SqlValues.listed(shape.element ?? shape)
      case Kind.DICTIONARY:
        return `System.Collections.Generic.Dictionary\`2[${SqlValues.argument(shape.key)},${SqlValues.argument(shape.value)}]`
      case Kind.CUSTOM:
        return `${SqlValues.SERVER}.Rpc.ValueTypes.RawCustomValue`
      case Kind.REQUEST:
        return `${SqlValues.SERVER}.OperationRequest`
      case Kind.RESPONSE:
        return `${SqlValues.SERVER}.OperationResponse`
      case Kind.EVENT:
        return `${SqlValues.SERVER}.EventData`
      default:
        return DotNetType.named(shape)
    }
  }

  /**
   * What .NET prints for an array of some element type
   * @param element exact type of each item
   */
  private static listed(element: Shape): string {
    return element.kind === Kind.CUSTOM
      ? `${SqlValues.SERVER}.Rpc.ValueTypes.RawCustomArray`
      : `${SqlValues.named(element)}[]`
  }

  /**
   * A key or value type between a dictionary's brackets
   * @param shape the declared type, or null
   */
  private static argument(shape: Shape | null): string {
    return shape === null ? 'System.Object' : SqlValues.named(shape)
  }
}
