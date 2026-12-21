import { EncoderError } from '@netifyjs/netify'

import { BinaryFieldEncoders } from '../../format/bytes/encoders/index.ts'
import type { BinaryResolver } from '../../format/bytes/resolver/index.ts'
import type { Write } from '../../format/bytes/write/index.ts'
import type { ByteWriter } from '../../format/bytes/writer/index.ts'
import type { TransformField } from '../../field/transform/index.ts'
import type { WireCache } from '../cache/index.ts'

/**
 * Writes transformed fields with the wire value comparing them came up with
 * @class
 */
export class DeltaWriter {
  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Compiles a writer for a transformed field
   * @param field the transform field
   * @param resolve nested shape compiler
   * @param cache wire value left by the comparison
   */
  public static transform(
    field: TransformField<unknown, unknown>,
    resolve: BinaryResolver,
    cache: WireCache,
  ): Write {
    const inner = BinaryFieldEncoders.plain(field.inner, resolve)

    return (value: unknown, writer: ByteWriter): void => {
      const cached = cache.has && Object.is(cache.input, value)
      const wire = cached ? cache.wire : field.toWire(value)
      cache.has = false
      cache.input = undefined
      cache.wire = undefined

      if (cached) {
        const reason = field.breach(value)
        if (reason !== null) throw new EncoderError(reason)
      }

      inner(wire, writer)
    }
  }
}
