import { ByteBuf } from '@netifyjs/netify'

/**
 * Hears one session's share of a batch
 * @param id the session on the client's shard
 * @param bytes the whole batch, borrowed for the call
 * @param start where the session's frames begin
 * @param size how many bytes they take
 * @param from the shard that sent the batch
 */
export type BatchVisitor = (
  id: number,
  bytes: Uint8Array,
  start: number,
  size: number,
  from: number,
) => void

/**
 * Everything a batch held as it was taken
 */
export type BatchTaken = {
  /**
   * Every entry, ready for the link
   */
  readonly bytes: Uint8Array

  /**
   * Sessions with bytes in it
   */
  readonly ids: readonly number[]
}

/**
 * Session bytes bound for one shard, packed as id, size and frames
 * @class
 */
export class Batch {
  /**
   * Bytes an entry takes before its frames
   */
  public static readonly HEAD: number = 8

  /**
   * Where entries pile up
   */
  private readonly buffer: ByteBuf

  /**
   * Sessions with bytes waiting
   */
  private readonly ids: Set<number>

  /**
   * Session of the newest entry, or -1
   */
  private latest: number

  /**
   * Where the newest entry keeps its size
   */
  private sized: number

  /**
   * @param capacity room to start with
   */
  private constructor(capacity: number) {
    this.buffer = ByteBuf.allocate(capacity)
    this.ids = new Set<number>()
    this.latest = -1
    this.sized = 0
  }

  /**
   * An empty batch
   * @param capacity room to start with
   */
  public static of(capacity: number): Batch {
    return new Batch(capacity)
  }

  /**
   * Bytes waiting
   */
  public get size(): number {
    return this.buffer.readableBytes
  }

  /**
   * Bytes a write would add
   * @param id the session
   * @param size its frames
   */
  public cost(id: number, size: number): number {
    return id === this.latest ? size : Batch.HEAD + size
  }

  /**
   * Copies a session's frames in
   * @param id the session
   * @param source holds its frames
   * @param start where they begin
   * @param size how many bytes they take
   */
  public add(
    id: number,
    source: Uint8Array,
    start: number,
    size: number,
  ): void {
    const buffer = this.buffer

    if (id === this.latest) {
      buffer.setUint32(this.sized, buffer.getUint32(this.sized) + size)
    } else {
      buffer.writeUint32(id)
      this.sized = buffer.writerIndex
      buffer.writeUint32(size)
      this.latest = id
      this.ids.add(id)
    }

    buffer.ensureWritable(size)
    const at = buffer.writerIndex
    ByteBuf.copyBytes(
      source,
      start,
      buffer.array,
      buffer.arrayOffset + at,
      size,
    )
    buffer.writerIndex = at + size
  }

  /**
   * Hands over a copy of everything and starts again empty
   */
  public take(): BatchTaken {
    const taken: BatchTaken = {
      bytes: this.buffer.readBytes(this.buffer.readableBytes),
      ids: [...this.ids],
    }

    this.clear()
    return taken
  }

  /**
   * Drops everything waiting
   */
  public clear(): void {
    this.buffer.clear()
    this.ids.clear()
    this.latest = -1
    this.sized = 0
  }

  /**
   * A batch of one entry, ready for the link
   * @param id the session
   * @param source holds its frames
   * @param start where they begin
   * @param size how many bytes they take
   */
  public static one(
    id: number,
    source: Uint8Array,
    start: number,
    size: number,
  ): Uint8Array {
    const packed = new Uint8Array(Batch.HEAD + size)
    const view = new DataView(packed.buffer)

    view.setUint32(0, id)
    view.setUint32(4, size)
    ByteBuf.copyBytes(source, start, packed, Batch.HEAD, size)

    return packed
  }

  /**
   * Walks the entries of a batch that crossed the link
   * @param bytes the whole batch
   * @param from the shard that sent it
   * @param visit gets each entry in order
   */
  public static read(
    bytes: Uint8Array,
    from: number,
    visit: BatchVisitor,
  ): void {
    let at = 0
    while (at + Batch.HEAD <= bytes.length) {
      const id = Batch.word(bytes, at)
      const start = at + Batch.HEAD
      const size = Batch.word(bytes, at + 4)
      if (start + size > bytes.length) throw new Error('Batch is cut short')

      visit(id, bytes, start, size, from)
      at = start + size
    }
  }

  /**
   * A big endian 32 bit number out of a batch
   * @param bytes the batch
   * @param at where the number starts
   */
  private static word(bytes: Uint8Array, at: number): number {
    return (
      (((bytes[at] ?? 0) << 24) |
        ((bytes[at + 1] ?? 0) << 16) |
        ((bytes[at + 2] ?? 0) << 8) |
        (bytes[at + 3] ?? 0)) >>>
      0
    )
  }
}
