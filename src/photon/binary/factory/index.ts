/* eslint-disable @typescript-eslint/no-extraneous-class */
import {
  type BinaryProtocol,
  SerializationProtocol,
} from '../protocol/index.ts'
import { Protocol16 } from '../v16/index.ts'
import { Protocol18 } from '../v18/index.ts'

/**
 * Picks the protocol a client asked for
 * @class
 */
export class BinaryProtocolFactory {
  /**
   * The protocol behind a client's serialisation protocol id
   * @param id what the client announced
   */
  public static create(id: number): BinaryProtocol {
    if (id === SerializationProtocol.GP_BINARY_V18) return new Protocol18()

    return new Protocol16()
  }
}
