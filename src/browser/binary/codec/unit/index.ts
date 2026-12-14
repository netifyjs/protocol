import type { BrowserBinaryReader } from '../reader/index.ts'
import type { BrowserBinaryWriter } from '../writer/index.ts'

/**
 * Compiled binary shape capable of reading and writing one packet type
 */
export type BinaryUnit<P = unknown> = {
  /**
   * Reads a full packet from the active reader
   * @param reader active binary reader
   */
  read(reader: BrowserBinaryReader): P

  /**
   * Writes a full packet into the active writer
   * @param packet instance to encode
   * @param writer active binary writer
   */
  write(packet: object, writer: BrowserBinaryWriter): void
}
