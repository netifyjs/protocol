import { PacketWriter } from '../../../format/binary/writer/index.ts'

/**
 * Bytes shared by the frames of one tick
 * @class
 */
export class SyncArena extends PacketWriter {
  /**
   * Most bytes one tick can hold
   */
  private static readonly most: number = 256 * 1024 * 1024

  /**
   * Starts empty
   */
  public constructor() {
    super(SyncArena.most, 'big')
  }

  /**
   * Copies a piece of another arena onto the end
   * @param source where the piece is
   * @param at its first byte
   * @param size how long it is
   */
  public append(source: SyncArena, at: number, size: number): void {
    const to = this.room(size)
    const from = source.buffer
    const target = this.buffer
    if (size > 32) {
      target.set(from.subarray(at, at + size), to)
      return
    }

    for (let index = 0; index < size; index++) {
      target[to + index] = from[at + index] ?? 0
    }
  }

  /**
   * Copies a piece of another arena onto the end with another first byte
   * @param first the byte
   * @param source where the piece is
   * @param at its first byte
   * @param size how long it is
   */
  public appendAs(
    first: number,
    source: SyncArena,
    at: number,
    size: number,
  ): void {
    const to = this.room(size)
    const from = source.buffer
    const target = this.buffer
    target[to] = first
    if (size > 32) {
      target.set(from.subarray(at + 1, at + size), to + 1)
      return
    }

    for (let index = 1; index < size; index++) {
      target[to + index] = from[at + index] ?? 0
    }
  }
}
