import type { ByteReader } from '../reader/index.ts'
import type { ByteWriter } from '../writer/index.ts'

/**
 * Compiled packet shape contract for nested references
 */
export type BinaryUnit<P> = {
  /**
   * Reads a full packet from the wire
   * @param reader active binary reader
   */
  read(reader: ByteReader): P

  /**
   * Writes a full packet onto the wire
   * @param packet instance to encode
   * @param writer active binary writer
   */
  write(packet: object, writer: ByteWriter): void
}
