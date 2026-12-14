import type { PacketReader } from '../../reader/index.ts'
import type { PacketWriter } from '../../writer/index.ts'

/**
 * Compiled packet shape contract for nested references
 */
export type BinaryUnit<P> = {
  /**
   * Reads a full packet from the wire
   * @param reader active binary reader
   */
  read(reader: PacketReader): P

  /**
   * Writes a full packet onto the wire
   * @param packet instance to encode
   * @param writer active binary writer
   */
  write(packet: object, writer: PacketWriter): void

  /**
   * Most bytes a packet's fields can take
   * @param packet instance to size
   */
  bound(packet: object): number
}
