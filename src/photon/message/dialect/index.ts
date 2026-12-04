/* eslint-disable @typescript-eslint/no-extraneous-class */
import { BinaryProtocolFactory } from '../../binary/factory/index.ts'
import {
  type BinaryProtocol,
  SerializationProtocol,
} from '../../binary/protocol/index.ts'
import {
  Subprotocol,
  type SubprotocolName,
} from '../../websocket/subprotocol/index.ts'

/**
 * Matches protocol names and version numbers to serialisers
 * @class
 */
export class Dialect {
  /**
   * The serialiser behind a protocol name, or null
   * @param name what the connection speaks
   */
  public static of(name: SubprotocolName): BinaryProtocol | null {
    switch (name) {
      case Subprotocol.GP_BINARY_V16:
        return BinaryProtocolFactory.create(SerializationProtocol.GP_BINARY_V16)
      case Subprotocol.GP_BINARY_V18:
        return BinaryProtocolFactory.create(SerializationProtocol.GP_BINARY_V18)
      default:
        return null
    }
  }

  /**
   * The binary protocol with this name, or null
   * @param name text from an init request
   */
  public static named(name: string | null): SubprotocolName | null {
    if (name === Subprotocol.GP_BINARY_V16) return Subprotocol.GP_BINARY_V16
    if (name === Subprotocol.GP_BINARY_V18) return Subprotocol.GP_BINARY_V18

    return null
  }

  /**
   * The binary protocol with this minor version, or null
   * @param minor 6 or 8, or 16 or 18
   */
  public static versioned(minor: number): SubprotocolName | null {
    if (minor === 6 || minor === 16) return Subprotocol.GP_BINARY_V16
    if (minor === 8 || minor === 18) return Subprotocol.GP_BINARY_V18

    return null
  }

  /**
   * The minor version a binary protocol announces
   * @param name what the connection speaks
   */
  public static minor(name: SubprotocolName): number {
    return name === Subprotocol.GP_BINARY_V18 ? 8 : 6
  }
}
