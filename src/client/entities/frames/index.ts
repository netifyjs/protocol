import { Seen } from '../../../control/index.ts'
import type { ByteReader } from '../../../format/bytes/reader/index.ts'
import { FrameStamp, type KnownStamps } from '../../../sync/stamp/index.ts'

/**
 * Frames the client has, for telling the server
 * @class
 */
export class SeenFrames implements KnownStamps {
  /**
   * Frames an acknowledgement covers
   */
  private static readonly span: number = 256

  /**
   * Stamp of the frame in each place
   */
  private readonly stamps: (FrameStamp | null)[]

  /**
   * Highest frame so far
   */
  private newest: number

  /**
   * Newest stamp without a number, or null
   */
  private ordered: FrameStamp | null

  /**
   * Starts with none
   */
  public constructor() {
    this.stamps = new Array<FrameStamp | null>(SeenFrames.span).fill(null)
    this.newest = 0
    this.ordered = null
  }

  /**
   * Reads a frame's stamp, or null if it can't be told any more
   * @param reader where it comes from
   */
  public read(reader: ByteReader): FrameStamp | null {
    return FrameStamp.read(reader, this)
  }

  /**
   * Takes note of a frame without a number
   * @param stamp when it's from
   */
  public follow(stamp: FrameStamp): void {
    this.ordered = stamp
  }

  /**
   * Takes note of a numbered frame
   * @param stamp when it's from
   */
  public add(stamp: FrameStamp): void {
    const place = stamp.frame % SeenFrames.span
    if ((this.stamps[place]?.frame ?? 0) > stamp.frame) return

    this.stamps[place] = stamp
    this.newest = Math.max(this.newest, stamp.frame)
  }

  /**
   * Forgets every frame
   */
  public clear(): void {
    this.stamps.fill(null)
    this.newest = 0
    this.ordered = null
  }

  /**
   * Looks up a numbered frame, or null
   * @param frame its number
   */
  public find(frame: number): FrameStamp | null {
    if (frame <= 0) return null

    const stamp = this.stamps[frame % SeenFrames.span] ?? null
    return stamp?.frame === frame ? stamp : null
  }

  /**
   * Newest stamp without a number, or null
   */
  public get latest(): FrameStamp | null {
    return this.ordered
  }

  /**
   * Highest frame so far
   */
  public get last(): number {
    return this.newest
  }

  /**
   * What the server may still wonder about, up to a frame
   * @param newest the frame
   * @param epoch epoch the frames belong to
   * @param floor tick of the oldest frame it waits for
   */
  public seen(newest: number, epoch: number, floor: number): Seen {
    const bits = new Uint8Array(SeenFrames.span / 8)
    let size = 0

    for (let back = 0; back < SeenFrames.span; back++) {
      const number = newest - 1 - back
      if (number <= 0) break

      const stamp = this.find(number)
      if (stamp === null) continue
      if (stamp.tick < floor) break

      bits[back >> 3] = (bits[back >> 3] ?? 0) | (1 << (back & 7))
      size = (back >> 3) + 1
    }

    return Seen.of({
      epoch,
      newest,
      before: bits.subarray(0, size),
    })
  }
}
