import { DecoderError } from '@netifyjs/netify/errors'

import type { ByteReader } from '../../format/bytes/reader/index.ts'
import type { ByteWriter } from '../../format/bytes/writer/index.ts'

/**
 * Stamps a client can measure the next one from
 */
export type KnownStamps = {
  /**
   * Newest without a number, or null
   */
  readonly latest: FrameStamp | null

  /**
   * Highest frame number so far
   */
  readonly last: number

  /**
   * Looks up a numbered one
   * @param frame the frame's number
   */
  find(frame: number): FrameStamp | null
}

/**
 * What a stamp says
 */
export type FrameStampValues = {
  /**
   * Goes up each time the viewer starts over
   */
  readonly epoch: number

  /**
   * Tick the values are from
   */
  readonly tick: number

  /**
   * World time the values are from in ms
   */
  readonly time: number

  /**
   * Newest input the server has applied, or 0
   */
  readonly turn: number

  /**
   * Number to acknowledge, or 0
   */
  readonly frame: number

  /**
   * Ticks back to the oldest frame still in flight
   */
  readonly behind: number
}

/**
 * When a frame is from, at the front of every one
 * @class
 */
export class FrameStamp {
  /**
   * Most bytes one takes
   */
  public static readonly most: number = 48

  /**
   * Most frames between a stamp and the one it's measured from
   */
  private static readonly span: number = 128

  /**
   * Goes up each time the viewer starts over
   */
  public readonly epoch: number

  /**
   * Tick the values are from
   */
  public readonly tick: number

  /**
   * World time the values are from in ms
   */
  public readonly time: number

  /**
   * Newest input the server has applied, or 0
   */
  public readonly turn: number

  /**
   * Number to acknowledge, or 0
   */
  public readonly frame: number

  /**
   * Ticks back to the oldest frame still in flight
   */
  public readonly behind: number

  /**
   * @param values what it says
   */
  private constructor(values: FrameStampValues) {
    this.epoch = values.epoch
    this.tick = values.tick
    this.time = values.time
    this.turn = values.turn
    this.frame = values.frame
    this.behind = values.behind
  }

  /**
   * Stamps a frame
   * @param values what it says
   */
  public static of(values: FrameStampValues): FrameStamp {
    return new FrameStamp(values)
  }

  /**
   * Stamps the end of a view
   * @param epoch epoch that starts after it
   */
  public static end(epoch: number): FrameStamp {
    return new FrameStamp({
      epoch,
      tick: 0,
      time: 0,
      turn: 0,
      frame: 0,
      behind: 0,
    })
  }

  /**
   * Reads one, or null if the stamp it's measured from is gone
   * @param reader where it comes from
   * @param known stamps the client has
   */
  public static read(
    reader: ByteReader,
    known: KnownStamps,
  ): FrameStamp | null {
    const start = reader.varUint()
    if (start % 2 === 1) return FrameStamp.readWhole((start - 1) / 2, reader)

    const gap = Math.floor(start / 8)
    const frame = gap === 0 ? 0 : FrameStamp.near(known.last, reader.uint16())
    const base = gap === 0 ? known.latest : known.find(frame - gap)
    if (base === null) return null

    const drift = reader.varInt()
    const isOdd = (start & 2) !== 0
    const steps = isOdd ? reader.varUint() : Math.max(gap, 1)
    const behind = isOdd ? reader.varUint() : steps - 1
    const turns = (start & 4) === 0 ? 0 : reader.varUint()
    const tick = base.tick + steps
    const time = base.timeAt(tick) + drift
    const turn = base.turn + turns
    if (
      !Number.isSafeInteger(tick) ||
      !Number.isSafeInteger(time) ||
      !Number.isSafeInteger(turn) ||
      time < 0
    ) {
      throw new DecoderError('Frame stamp is invalid')
    }

    return new FrameStamp({
      epoch: base.epoch,
      tick,
      time,
      turn,
      frame,
      behind,
    })
  }

  /**
   * Writes it as the difference from one the client has
   * @param writer where it goes
   * @param base the one the client has, or null
   */
  public write(writer: ByteWriter, base: FrameStamp | null): void {
    if (base === null || !this.follows(base)) {
      this.writeWhole(writer)
      return
    }

    const gap = this.frame - base.frame
    const steps = this.tick - base.tick
    const turns = this.turn - base.turn
    const isOdd = steps !== Math.max(gap, 1) || this.behind !== steps - 1
    writer.varUint(gap * 8 + (turns > 0 ? 4 : 0) + (isOdd ? 2 : 0))
    if (gap > 0) writer.uint16(this.frame % 0x10000)

    writer.varInt(this.time - base.timeAt(this.tick))
    if (isOdd) {
      writer.varUint(steps)
      writer.varUint(this.behind)
    }

    if (turns > 0) writer.varUint(turns)
  }

  /**
   * Whether it can be written as the difference from another
   * @param base the other
   */
  private follows(base: FrameStamp): boolean {
    if (this.epoch !== base.epoch) return false
    if (this.tick < base.tick || this.turn < base.turn) return false
    if (this.frame === 0) return base.frame === 0

    const gap = this.frame - base.frame
    return base.frame > 0 && gap > 0 && gap <= FrameStamp.span
  }

  /**
   * Guesses the time of a later tick from the pace so far
   * @param tick the tick
   */
  private timeAt(tick: number): number {
    if (this.tick === 0) return this.time

    return this.time + Math.round((this.time / this.tick) * (tick - this.tick))
  }

  /**
   * Writes every number in full
   * @param writer where they go
   */
  private writeWhole(writer: ByteWriter): void {
    writer.varUint(this.epoch * 2 + 1)
    writer.varUint(this.tick)
    writer.varUint(this.time)
    writer.varUint(this.turn)
    writer.varUint(this.frame)
    writer.varUint(this.behind)
  }

  /**
   * Reads one with every number in full
   * @param epoch epoch it belongs to
   * @param reader where the rest comes from
   */
  private static readWhole(epoch: number, reader: ByteReader): FrameStamp {
    return new FrameStamp({
      epoch,
      tick: reader.varUint(),
      time: reader.varUint(),
      turn: reader.varUint(),
      frame: reader.varUint(),
      behind: reader.varUint(),
    })
  }

  /**
   * Finds the frame number closest to another that ends in two bytes
   * @param last the other number
   * @param end the two bytes
   */
  private static near(last: number, end: number): number {
    return last + (((end - last) << 16) >> 16)
  }
}
