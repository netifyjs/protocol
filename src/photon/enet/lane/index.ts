import { Delivery, Frame } from '../../frame/index.ts'
import { type Command, CommandType } from '../command/index.ts'

/**
 * What a lane made of a command that arrived
 */
export const Admission = {
  /**
   * New, and kept
   */
  FRESH: 0,

  /**
   * Seen before
   */
  DUPLICATE: 1,

  /**
   * Too far ahead to keep
   */
  REFUSED: 2,

  /**
   * No honest sender would send it
   */
  BROKEN: 3,
} as const

/**
 * One of the admissions
 */
export type AdmissionCode = (typeof Admission)[keyof typeof Admission]

/**
 * Sequencing state of one channel of a connection
 * @class
 */
export class EnetLane {
  /**
   * Channel number
   */
  public readonly id: number

  /**
   * Reliable commands waiting to be sent
   */
  public readonly reliables: Command[]

  /**
   * Unreliable commands waiting to be sent
   */
  public readonly unreliables: Command[]

  /**
   * Sequence number of the last reliable command queued
   */
  public sent: number

  /**
   * Sequence number of the last unordered reliable command queued
   */
  public loose: number

  /**
   * Number of the last unreliable command queued
   */
  public unreliable: number

  /**
   * Reliable commands sent and not acked yet
   */
  public flying: number

  /**
   * Payload bytes kept for later
   */
  public weight: number

  /**
   * Sequence number of the last reliable command handed on
   */
  private delivered: number

  /**
   * Highest sequence number with nothing missing below it
   */
  private complete: number

  /**
   * Reliable commands that can't be handed on yet
   */
  private readonly backlog: Map<number, Command>

  /**
   * Number of the last unreliable command handed on
   */
  private newest: number

  /**
   * Unreliable commands waiting for a reliable one
   */
  private held: Command[]

  /**
   * Highest unordered sequence number with nothing missing below it
   */
  private settled: number

  /**
   * Unordered sequence numbers seen above the settled one
   */
  private readonly seen: Set<number>

  /**
   * Pieces of unordered messages that aren't whole yet
   */
  private readonly pieces: Map<number, Command>

  /**
   * Messages ready for the application
   */
  private ready: Frame[]

  /**
   * @param id channel number
   */
  public constructor(id: number) {
    this.id = id
    this.reliables = []
    this.unreliables = []
    this.sent = 0
    this.loose = 0
    this.unreliable = 0
    this.flying = 0
    this.weight = 0
    this.delivered = 0
    this.complete = 0
    this.backlog = new Map<number, Command>()
    this.newest = 0
    this.held = []
    this.settled = 0
    this.seen = new Set<number>()
    this.pieces = new Map<number, Command>()
    this.ready = []
  }

  /**
   * Whether a fragment's fields agree with each other
   * @param command a fragment
   * @param limit largest message in bytes
   */
  private static sound(command: Command, limit: number): boolean {
    const count = command.word(1)
    const number = command.word(2)
    const total = command.word(3)
    const offset = command.word(4)

    return (
      total > 0 &&
      total <= limit &&
      count >= 1 &&
      count <= total &&
      number >= 0 &&
      number < count &&
      offset >= 0 &&
      offset < total &&
      offset + command.payload.length <= total &&
      command.word(0) + number === command.sequence
    )
  }

  /**
   * Moves the reliable counters by a connection's secret offset
   * @param offset a number from 0 to 255
   * @param absolute whether the offset replaces the counters
   */
  public shift(offset: number, absolute: boolean): void {
    this.delivered = absolute ? offset : this.delivered + offset
    this.complete = absolute ? offset : this.complete + offset
    this.settled = absolute ? offset : this.settled + offset
    this.sent = absolute ? offset : this.sent + offset
    this.loose = absolute ? offset : this.loose + offset
  }

  /**
   * Takes a reliable message or fragment that has a place in the order
   * @param command what arrived
   * @param window how far ahead it may be
   * @param limit largest message in bytes
   */
  public order(command: Command, window: number, limit: number): AdmissionCode {
    const sequence = command.sequence
    if (sequence <= this.delivered || this.backlog.has(sequence)) {
      return Admission.DUPLICATE
    }

    if (sequence > this.complete + window) return Admission.REFUSED
    if (
      command.type === CommandType.FRAGMENT &&
      !EnetLane.sound(command, limit)
    ) {
      return Admission.BROKEN
    }

    this.backlog.set(sequence, command)
    this.weight += command.payload.length

    while (this.backlog.has(this.complete + 1)) {
      this.complete += 1
    }

    return this.advance() ? Admission.FRESH : Admission.BROKEN
  }

  /**
   * Takes a message that may be lost but not overtaken
   * @param command what arrived
   * @param capacity most commands that may wait for a reliable one
   */
  public follow(command: Command, capacity: number): void {
    const number = command.word(0)
    if (command.sequence < this.delivered || number <= this.newest) return

    if (command.sequence <= this.delivered) {
      this.newest = number
      this.ready.push(Frame.of(command.payload, Delivery.UNRELIABLE, this.id))
      return
    }

    if (this.held.length >= capacity) return
    if (this.held.some((other: Command): boolean => other.word(0) === number)) {
      return
    }

    this.held.push(command)
    this.weight += command.payload.length
  }

  /**
   * Takes a reliable message or fragment that has no place in an order
   * @param command what arrived
   * @param window how far ahead it may be
   * @param limit largest message in bytes
   */
  public scatter(
    command: Command,
    window: number,
    limit: number,
  ): AdmissionCode {
    const sequence = command.sequence
    if (sequence <= this.settled || this.seen.has(sequence)) {
      return Admission.DUPLICATE
    }

    if (sequence > this.settled + window) return Admission.REFUSED
    if (
      command.type === CommandType.LOOSE_FRAGMENT &&
      !EnetLane.sound(command, limit)
    ) {
      return Admission.BROKEN
    }

    this.seen.add(sequence)

    while (this.seen.delete(this.settled + 1)) {
      this.settled += 1
    }

    if (command.type !== CommandType.LOOSE_FRAGMENT) {
      this.ready.push(
        Frame.of(command.payload, Delivery.RELIABLE_UNSEQUENCED, this.id),
      )
      return Admission.FRESH
    }

    this.pieces.set(sequence, command)
    this.weight += command.payload.length

    const first = this.pieces.get(command.word(0))
    if (first === undefined || !this.whole(first)) return Admission.FRESH

    const payload = this.assemble(this.pieces, first)
    if (payload === null) return Admission.BROKEN

    this.ready.push(Frame.of(payload, Delivery.RELIABLE_UNSEQUENCED, this.id))
    return Admission.FRESH
  }

  /**
   * Hands over the messages that became ready
   */
  public collect(): Frame[] {
    const ready = this.ready
    this.ready = []

    return ready
  }

  /**
   * Readies every reliable message that's next in line
   */
  private advance(): boolean {
    for (;;) {
      this.release()

      const next = this.backlog.get(this.delivered + 1)
      if (next === undefined) return true

      if (next.type !== CommandType.FRAGMENT) {
        this.backlog.delete(next.sequence)
        this.weight -= next.payload.length
        this.delivered = next.sequence
        this.ready.push(Frame.reliable(next.payload, this.id))
        continue
      }

      const last = next.sequence + next.word(1) - 1
      if (next.word(2) !== 0) return false
      if (this.complete < last) return true

      const payload = this.assemble(this.backlog, next)
      if (payload === null) return false

      this.delivered = last
      this.ready.push(Frame.reliable(payload, this.id))
    }
  }

  /**
   * Readies the unreliable messages whose reliable one has been handed on
   */
  private release(): void {
    if (this.held.length === 0) return

    const waiting: Command[] = []
    this.held.sort(
      (left: Command, right: Command): number => left.word(0) - right.word(0),
    )

    for (const command of this.held) {
      if (command.sequence > this.delivered) {
        waiting.push(command)
        continue
      }

      this.weight -= command.payload.length
      if (command.sequence < this.delivered) continue
      if (command.word(0) <= this.newest) continue

      this.newest = command.word(0)
      this.ready.push(Frame.of(command.payload, Delivery.UNRELIABLE, this.id))
    }

    this.held = waiting
  }

  /**
   * Whether every piece of an unordered message is here
   * @param first the piece numbered 0
   */
  private whole(first: Command): boolean {
    for (let index = 0; index < first.word(1); index += 1) {
      if (!this.pieces.has(first.sequence + index)) return false
    }

    return true
  }

  /**
   * Joins the pieces of a message, or null
   * @param store where the pieces are kept
   * @param first the piece numbered 0
   */
  private assemble(
    store: Map<number, Command>,
    first: Command,
  ): Uint8Array | null {
    const count = first.word(1)
    const total = first.word(3)
    const payload = new Uint8Array(total)
    let filled = 0

    for (let index = 0; index < count; index += 1) {
      const piece = store.get(first.sequence + index)
      if (piece === undefined) return null
      if (
        piece.type !== first.type ||
        piece.word(0) !== first.sequence ||
        piece.word(1) !== count ||
        piece.word(3) !== total
      ) {
        return null
      }

      store.delete(piece.sequence)
      this.weight -= piece.payload.length
      filled += piece.payload.length
      payload.set(piece.payload, piece.word(4))
    }

    return filled === total ? payload : null
  }
}
