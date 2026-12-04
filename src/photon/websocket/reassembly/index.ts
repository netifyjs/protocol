import type { WebSocketFrame } from '@netifyjs/netify'

/**
 * Joins the fragments of one WebSocket message
 * @class
 */
export class Reassembly {
  /**
   * Longest message in bytes
   */
  private readonly limit: number

  /**
   * Fragments of the message so far
   */
  private parts: Uint8Array[]

  /**
   * Bytes in those fragments
   */
  private size: number

  /**
   * @param limit longest message in bytes
   */
  public constructor(limit: number) {
    this.limit = limit
    this.parts = []
    this.size = 0
  }

  /**
   * A message has started and not finished
   */
  public get open(): boolean {
    return this.parts.length > 0
  }

  /**
   * Takes the next fragment and gives the whole message, or null
   * @param frame a first frame or a continuation
   */
  public add(frame: WebSocketFrame): Uint8Array | null {
    const part = frame.content.toUint8Array().slice()
    const size = this.size + part.length
    if (size > this.limit) {
      this.reset()
      throw new RangeError('Message is too large')
    }

    if (frame.finalFragment && !this.open) return part

    this.parts.push(part)
    this.size = size
    if (!frame.finalFragment) return null

    const whole = new Uint8Array(size)
    let offset = 0
    for (const piece of this.parts) {
      whole.set(piece, offset)
      offset += piece.length
    }

    this.reset()
    return whole
  }

  /**
   * Forgets the message so far
   */
  private reset(): void {
    this.parts = []
    this.size = 0
  }
}
