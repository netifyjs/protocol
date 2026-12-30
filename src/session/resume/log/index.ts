import { LaneMark } from '../../../control/mark/index.ts'
import { LaneError } from '../error/index.ts'
import type { ResumeLimits } from '../limits/index.ts'
import type { ResumeOptions } from '../options/index.ts'

/**
 * Encoded packet as it went out
 */
export type ResumeData = Uint8Array | string

/**
 * Packet the other end may still miss
 */
export type ResumeFrame = {
  /**
   * Lane it went out on
   */
  readonly lane: number

  /**
   * Its number on that lane
   */
  readonly number: number

  /**
   * The encoded packet
   */
  readonly data: ResumeData
}

/**
 * Where one lane stands
 */
export type LaneState = {
  /**
   * Last number given out
   */
  sent: number

  /**
   * Last number the other end has
   */
  acked: number

  /**
   * Last number thrown away unacked
   */
  dropped: number

  /**
   * Last number that went out before the connection dropped
   */
  cut: number

  /**
   * Packets received without a gap
   */
  received: number

  /**
   * Packets received past a gap, or null
   */
  ahead: Set<number> | null
}

/**
 * Numbers packets both ways and keeps what may be missing
 * @class
 */
export class ResumeLog {
  /**
   * Packets between two acks
   */
  public static readonly ackEvery: number = 32

  /**
   * Packets kept by default
   */
  public static readonly defaultMaxPackets: number = 1024

  /**
   * Bytes kept by default
   */
  public static readonly defaultMaxBytes: number = 1024 * 1024

  /**
   * Fewest packets worth keeping
   */
  private static readonly leastPackets: number = 64

  /**
   * Most gaps to remember on a lane
   */
  private static readonly maxAhead: number = 1024

  /**
   * Slots to free up at once
   */
  private static readonly compactAt: number = 256

  /**
   * How much to keep
   */
  private readonly limits: ResumeLimits

  /**
   * Lanes in use
   */
  protected readonly lanes: Map<number, LaneState>

  /**
   * Kept packets, oldest first
   */
  protected frames: (ResumeFrame | undefined)[]

  /**
   * Where the oldest kept packet sits
   */
  private head: number

  /**
   * Bytes kept
   */
  protected bytes: number

  /**
   * Packets received since the last ack
   */
  private unacked: number

  /**
   * Whether an answer to a ping is on its way
   */
  private pinged: boolean

  /**
   * Whether the other end waits for an answer
   */
  private asked: boolean

  /**
   * Whether some kept packets arrived already
   */
  private stale: boolean

  /**
   * Whether the connection is gone
   */
  private parted: boolean

  /**
   * @param limits how much to keep
   */
  public constructor(limits: ResumeLimits) {
    this.limits = limits
    this.lanes = new Map<number, LaneState>()
    this.frames = []
    this.head = 0
    this.bytes = 0
    this.unacked = 0
    this.pinged = false
    this.asked = false
    this.stale = false
    this.parted = false
  }

  /**
   * Checks the limits and fills in defaults
   * @param options how much to keep
   */
  public static limits(options: ResumeOptions): ResumeLimits {
    const maxPackets = options.maxPackets ?? ResumeLog.defaultMaxPackets
    const maxBytes = options.maxBytes ?? ResumeLog.defaultMaxBytes
    if (!Number.isInteger(maxPackets) || maxPackets < ResumeLog.leastPackets) {
      throw new Error('Resume packet limit is invalid')
    }

    if (!Number.isInteger(maxBytes) || maxBytes < 1) {
      throw new Error('Resume byte limit is invalid')
    }

    return { maxPackets, maxBytes }
  }

  /**
   * How many packets are kept
   */
  public get size(): number {
    return this.frames.length - this.head
  }

  /**
   * Whether an ack is due
   */
  public get owesAck(): boolean {
    return this.asked || this.unacked >= ResumeLog.ackEvery
  }

  /**
   * Whether a ping gets its answer now, or with the next packet
   */
  public answers(): boolean {
    this.asked = this.unacked === 0
    return !this.asked
  }

  /**
   * Whether it's time to ask for an ack
   */
  public get wantsAck(): boolean {
    return !this.pinged && this.isHalfFull
  }

  /**
   * Notes that an ack was asked for
   */
  public ping(): void {
    this.pinged = true
  }

  /**
   * Notes that the connection is gone
   */
  public part(): void {
    this.parted = true
    for (const state of this.lanes.values()) state.cut = state.sent
  }

  /**
   * Notes that a connection is back
   */
  public join(): void {
    this.parted = false
    this.pinged = false
    this.asked = false
    for (const state of this.lanes.values()) {
      state.cut = Number.POSITIVE_INFINITY
    }
  }

  /**
   * Whether another packet fits without pushing one out
   * @param bytes how big it is
   */
  public hasRoom(bytes: number): boolean {
    if (this.stale) this.compact()

    return (
      this.size < this.limits.maxPackets &&
      this.bytes + bytes <= this.limits.maxBytes
    )
  }

  /**
   * Whether half the room is taken
   */
  private get isHalfFull(): boolean {
    return (
      this.size * 2 >= this.limits.maxPackets ||
      this.bytes * 2 >= this.limits.maxBytes
    )
  }

  /**
   * Number the next packet on a lane gets
   * @param lane lane number
   */
  public next(lane: number): number {
    return this.lane(lane).sent + 1
  }

  /**
   * Keeps a packet, false once one is lost for good
   * @param lane lane it went out on
   * @param data the encoded packet
   */
  public record(lane: number, data: ResumeData): boolean {
    const state = this.lane(lane)
    state.sent += 1
    this.frames.push({ lane, number: state.sent, data })
    this.bytes += data.length

    let whole = true
    while (
      this.size > this.limits.maxPackets ||
      this.bytes > this.limits.maxBytes
    ) {
      if (this.stale) {
        this.compact()
        continue
      }

      const frame = this.shift()
      if (frame === null) break

      const owner = this.lane(frame.lane)
      if (frame.number <= owner.acked) continue

      owner.dropped = frame.number
      if (frame.number > owner.cut) whole = false
    }

    return whole
  }

  /**
   * Counts a packet on a lane with order
   * @param lane lane it came in on
   */
  public arrived(lane: number): void {
    this.lane(lane).received += 1
    this.unacked += 1
  }

  /**
   * Whether a numbered packet is new
   * @param lane lane it came in on
   * @param number its number
   */
  public take(lane: number, number: number): boolean {
    const state = this.lane(lane)
    if (number <= state.received) return false

    if (number === state.received + 1) {
      state.received = number
      while (state.ahead?.delete(state.received + 1) === true) {
        state.received += 1
      }
    } else {
      state.ahead ??= new Set<number>()
      if (state.ahead.has(number)) return false
      if (state.ahead.size >= ResumeLog.maxAhead) {
        throw new LaneError('Too many packets are missing')
      }

      state.ahead.add(number)
    }

    this.unacked += 1
    return true
  }

  /**
   * What arrived so far
   */
  public marks(): LaneMark[] {
    this.unacked = 0
    this.asked = false

    const marks: LaneMark[] = []
    for (const [lane, state] of this.lanes) {
      if (state.received === 0 && (state.ahead?.size ?? 0) === 0) continue

      marks.push(
        LaneMark.of({
          lane,
          received: state.received,
          ahead: [...(state.ahead ?? [])],
        }),
      )
    }

    return marks
  }

  /**
   * Whether everything the other end misses is still here
   * @param marks what the other end has
   */
  public covers(marks: readonly LaneMark[]): boolean {
    const has = new Map<number, number>()
    for (const mark of marks) has.set(mark.lane, mark.received)

    for (const lane of has.keys()) {
      if (!this.lanes.has(lane)) return false
    }

    for (const [lane, state] of this.lanes) {
      const received = has.get(lane) ?? 0
      if (received < state.dropped || received > state.sent) return false
    }

    return true
  }

  /**
   * Forgets what the other end has
   * @param marks what the other end has
   */
  public acknowledge(marks: readonly LaneMark[]): void {
    this.pinged = false
    for (const mark of marks) {
      const state = this.lanes.get(mark.lane)
      if (state === undefined || mark.received > state.sent) continue
      if (mark.received <= state.acked) continue

      state.acked = mark.received
      this.stale = true
    }

    for (;;) {
      const frame = this.frames[this.head]
      if (frame === undefined) break
      if (frame.number > this.lane(frame.lane).acked) break

      this.shift()
    }

    if (this.size === 0) this.stale = false
    if (this.stale && this.isHalfFull) this.compact()
  }

  /**
   * Packets the other end misses, oldest first
   * @param marks what the other end has
   */
  public missing(marks: readonly LaneMark[]): ResumeFrame[] {
    const ahead = new Map<number, ReadonlySet<number>>()
    for (const mark of marks) {
      ahead.set(mark.lane, new Set<number>(mark.ahead))
    }

    const missing: ResumeFrame[] = []
    for (let index = this.head; index < this.frames.length; index++) {
      const frame = this.frames[index]
      if (frame === undefined) continue
      if (frame.number <= this.lane(frame.lane).acked) continue
      if (ahead.get(frame.lane)?.has(frame.number) === true) continue

      missing.push(frame)
    }

    return missing
  }

  /**
   * Throws everything away
   */
  public clear(): void {
    this.lanes.clear()
    this.frames = []
    this.head = 0
    this.bytes = 0
    this.unacked = 0
    this.pinged = false
    this.asked = false
    this.stale = false
  }

  /**
   * Drops every packet that arrived already
   */
  private compact(): void {
    const frames: ResumeFrame[] = []
    let bytes = 0
    for (let index = this.head; index < this.frames.length; index++) {
      const frame = this.frames[index]
      if (frame === undefined) continue
      if (frame.number <= this.lane(frame.lane).acked) continue

      frames.push(frame)
      bytes += frame.data.length
    }

    this.frames = frames
    this.head = 0
    this.bytes = bytes
    this.stale = false
  }

  /**
   * Drops the oldest kept packet, or null
   */
  private shift(): ResumeFrame | null {
    const frame = this.frames[this.head]
    if (frame === undefined) return null

    this.frames[this.head] = undefined
    this.head += 1
    this.bytes -= frame.data.length
    if (this.head === this.frames.length) {
      this.frames = []
      this.head = 0
    } else if (
      this.head >= ResumeLog.compactAt &&
      this.head * 2 >= this.frames.length
    ) {
      this.frames = this.frames.slice(this.head)
      this.head = 0
    }

    return frame
  }

  /**
   * State of a lane
   * @param lane lane number
   */
  private lane(lane: number): LaneState {
    const known = this.lanes.get(lane)
    if (known !== undefined) return known

    const state: LaneState = {
      sent: 0,
      acked: 0,
      dropped: 0,
      cut: this.parted ? 0 : Number.POSITIVE_INFINITY,
      received: 0,
      ahead: null,
    }

    this.lanes.set(lane, state)
    return state
  }
}
