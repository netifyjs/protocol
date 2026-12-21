/**
 * Compiled read and write steps for a nested packet
 */
export type TreeNode = {
  /**
   * Reads a whole packet off a plain value
   * @param raw plain value off the wire
   * @param skip key the format uses itself, or null
   */
  read(raw: unknown, skip?: string | null): unknown

  /**
   * Reads a whole packet off an object already checked to be plain
   * @param raw plain object off the wire
   * @param skip key the format uses itself, or null
   */
  readPlain(
    raw: Readonly<Record<string, unknown>>,
    skip?: string | null,
  ): unknown

  /**
   * Writes a whole packet's fields onto a plain object
   * @param packet what's being sent
   * @param target where the fields go
   */
  write(packet: object, target: Record<string, unknown>): void
}
