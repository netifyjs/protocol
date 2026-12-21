import { EncoderError, type Endian } from '@netifyjs/netify'

/**
 * Manages owned and borrowed backing buffers for binary packet writing
 * @class
 */
export class PacketBuffer {
  /**
   * Most bytes one packet can take
   */
  private readonly limit: number

  /**
   * Whether numbers go least significant byte first
   */
  protected readonly little: boolean

  /**
   * Its own buffer, grown as packets need
   */
  private own: Uint8Array

  /**
   * Numbers view over its own buffer, built lazily
   */
  private ownView: DataView | null

  /**
   * Where the packet is being written
   */
  protected buffer: Uint8Array

  /**
   * Numbers view over the active buffer, built lazily
   */
  private view: DataView | null

  /**
   * Where the packet started
   */
  protected origin: number

  /**
   * Where the next byte goes
   */
  protected position: number

  /**
   * Index the packet can't pass
   */
  private end: number

  /**
   * Whether it's writing into room someone else made
   */
  private borrowed: boolean

  /**
   * @param limit most bytes one packet can take
   * @param endian byte order of every number
   */
  protected constructor(limit: number, endian: Endian) {
    this.limit = limit
    this.little = endian === 'little'
    this.own = new Uint8Array(Math.min(limit, 256))
    this.ownView = null
    this.buffer = this.own
    this.view = null
    this.origin = 0
    this.position = 0
    this.end = this.own.length
    this.borrowed = false
  }

  /**
   * Bytes written since the packet started
   */
  public get length(): number {
    return this.position - this.origin
  }

  /**
   * A copy of the packet written into its own buffer
   */
  public copy(): Uint8Array {
    return this.own.slice(0, this.position)
  }

  /**
   * Zero-copy view of bytes written into its own buffer from an offset
   * @param start first byte offset
   */
  public slice(start = 0): Uint8Array {
    return this.own.subarray(start, this.position)
  }

  /**
   * Starts a packet in its own buffer with space reserved for a header
   * @param header bytes kept free in front
   */
  public start(header: number): void {
    this.buffer = this.own
    this.view = this.ownView
    this.origin = 0
    this.position = header
    this.end = this.own.length
    this.borrowed = false
  }

  /**
   * Starts a packet in room someone else made with space reserved for a header
   * @param target where the room is
   * @param offset where the packet starts
   * @param size bytes of room
   * @param header bytes kept free in front
   */
  public into(
    target: Uint8Array,
    offset: number,
    size: number,
    header: number,
  ): void {
    if (target !== this.buffer) {
      this.buffer = target
      this.view = null
    }

    this.origin = offset
    this.position = offset + header
    this.end = offset + size
    this.borrowed = true
  }

  /**
   * Detaches any borrowed buffer and restores the writer's own buffer
   */
  public release(): void {
    this.buffer = this.own
    this.view = this.ownView
    this.origin = 0
    this.position = 0
    this.end = this.own.length
    this.borrowed = false
  }

  /**
   * Lazy number view over the active buffer
   */
  protected get data(): DataView {
    if (this.view !== null) return this.view

    const buffer = this.buffer
    const view = new DataView(
      buffer.buffer,
      buffer.byteOffset,
      buffer.byteLength,
    )
    this.view = view
    if (buffer === this.own) this.ownView = view

    return view
  }

  /**
   * Makes room for the next field and says where it starts
   * @param size bytes it takes
   */
  protected room(size: number): number {
    const at = this.position
    const end = at + size
    if (end > this.end) this.grow(end)

    this.position = end
    return at
  }

  /**
   * Swaps in a bigger buffer and copies existing bytes across
   * @param size bytes needed in all
   */
  private grow(size: number): void {
    if (this.borrowed || size > this.limit) {
      throw new EncoderError('Packet is too large')
    }

    const own = new Uint8Array(
      Math.min(this.limit, Math.max(size, this.own.length * 2)),
    )
    own.set(this.own.subarray(0, this.position))
    this.own = own
    this.ownView = null
    this.buffer = own
    this.view = null
    this.end = own.length
  }
}
