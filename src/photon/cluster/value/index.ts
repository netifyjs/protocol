/* eslint-disable @typescript-eslint/no-extraneous-class */
import { ByteBuf } from '@netifyjs/netify'

import type { BinaryProtocol } from '../../binary/protocol/index.ts'
import type { PhotonValue } from '../../binary/value/index.ts'
import { Dialect } from '../../message/dialect/index.ts'
import { Subprotocol } from '../../websocket/subprotocol/index.ts'

/**
 * Photon values as bytes another shard or thread can read
 * @class
 */
export class ValueBytes {
  /**
   * A value as bytes, or null
   * @param value what to carry, or null
   */
  public static write(value: PhotonValue | null): Uint8Array | null {
    if (value === null) return null

    const buffer = ByteBuf.allocate(128)
    ValueBytes.serialiser().writeValue(value, buffer)

    return buffer.readBytes(buffer.readableBytes)
  }

  /**
   * The value some bytes carry, or null
   * @param bytes what write returned
   */
  public static read(bytes: Uint8Array | null): PhotonValue | null {
    return bytes === null
      ? null
      : ValueBytes.serialiser().readValue(ByteBuf.wrap(bytes))
  }

  /**
   * The format values cross in
   */
  private static serialiser(): BinaryProtocol {
    const serialiser = Dialect.of(Subprotocol.GP_BINARY_V18)
    if (serialiser === null) throw new Error('Protocol is unknown')

    return serialiser
  }
}
