/* eslint-disable @typescript-eslint/no-extraneous-class */
import { Kind } from '../../binary/kind/index.ts'
import type { Shape } from '../../binary/shape/index.ts'
import type { PhotonValue } from '../../binary/value/index.ts'

/**
 * Names Photon values the way the server's error messages do
 * @class
 */
export class DotNetType {
  /**
   * Type name of a value, or the word null
   * @param value what a client sent, or null
   */
  public static of(value: PhotonValue | null): string {
    if (value === null || value.kind === Kind.NULL) return 'null'

    return DotNetType.named(value.shape)
  }

  /**
   * Type name of a shape
   * @param shape exact type of a value
   */
  public static named(shape: Shape): string {
    switch (shape.kind) {
      case Kind.BOOL:
        return 'System.Boolean'
      case Kind.BYTE:
        return 'System.Byte'
      case Kind.SHORT:
        return 'System.Int16'
      case Kind.INT:
        return 'System.Int32'
      case Kind.LONG:
        return 'System.Int64'
      case Kind.FLOAT:
        return 'System.Single'
      case Kind.DOUBLE:
        return 'System.Double'
      case Kind.STRING:
        return 'System.String'
      case Kind.BYTES:
        return 'System.Byte[]'
      case Kind.ARRAY:
        return `${DotNetType.named(shape.element ?? shape)}[]`
      case Kind.HASHTABLE:
        return 'System.Collections.Hashtable'
      case Kind.DICTIONARY:
        return 'System.Collections.Generic.Dictionary'
      default:
        return 'System.Object'
    }
  }
}
