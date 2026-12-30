import type { ProbedMessage, ProbedPacket } from '../report/index.ts'

/**
 * Counts one packet class going one way
 * @class
 */
export class PacketTally {
  /**
   * Packets looked at closely between two reports
   */
  private static readonly budget: number = 20

  /**
   * Packets it remembers
   */
  private static readonly kept: number = 50

  /**
   * Name of the class
   */
  private readonly name: string

  /**
   * Whether the library uses it for itself
   */
  private readonly isBuiltIn: boolean

  /**
   * Which way they go
   */
  private readonly direction: 'in' | 'out'

  /**
   * Packets since the last report
   */
  private count: number

  /**
   * Packets looked at since the last report
   */
  private sampled: number

  /**
   * Packets measured since the last report
   */
  private measured: number

  /**
   * Usual length of the measured ones
   */
  private length: number

  /**
   * Handlers that finished since the last report
   */
  private handled: number

  /**
   * Time they took in ms
   */
  private time: number

  /**
   * Longest one in ms
   */
  private slowest: number

  /**
   * Longest time one held everyone up in ms
   */
  private blocked: number

  /**
   * Times the handler threw
   */
  private failures: number

  /**
   * Last error message, or null
   */
  private error: string | null

  /**
   * Latest ones, oldest first
   */
  private readonly recent: ProbedMessage[]

  /**
   * @param name name of the class
   * @param isBuiltIn whether the library uses it for itself
   * @param direction which way they go
   */
  public constructor(
    name: string,
    isBuiltIn: boolean,
    direction: 'in' | 'out',
  ) {
    this.name = name
    this.isBuiltIn = isBuiltIn
    this.direction = direction
    this.count = 0
    this.sampled = 0
    this.measured = 0
    this.length = 0
    this.handled = 0
    this.time = 0
    this.slowest = 0
    this.blocked = 0
    this.failures = 0
    this.error = null
    this.recent = []
  }

  /**
   * Whether it still wants to see a packet up close
   */
  public get isCurious(): boolean {
    return this.sampled < PacketTally.budget
  }

  /**
   * Counts a packet
   * @param count how many sessions got it
   */
  public add(count: number): void {
    this.count += count
  }

  /**
   * Remembers a packet
   * @param message the packet up close
   */
  public keep(message: ProbedMessage): void {
    this.sampled += 1
    this.recent.push(message)
    if (this.recent.length > PacketTally.kept) this.recent.shift()
    if (message.bytes === null) return

    this.measured += 1
    this.length += (message.bytes - this.length) / this.measured
  }

  /**
   * Takes note of the time a handler held everyone up
   * @param duration how long it was in ms
   */
  public held(duration: number): void {
    this.blocked = Math.max(this.blocked, duration)
  }

  /**
   * Takes note of a handler that finished
   * @param duration how long it took in ms
   */
  public finished(duration: number): void {
    this.handled += 1
    this.time += duration
    this.slowest = Math.max(this.slowest, duration)
  }

  /**
   * Takes note of a handler that threw
   * @param error what it threw
   */
  public failed(error: unknown): void {
    this.failures += 1
    this.error = error instanceof Error ? error.message : String(error)
  }

  /**
   * Hands over the counts and starts again
   * @param scale what to multiply counts by
   * @param isOpen whether to add the latest ones
   */
  public take(scale: number, isOpen: boolean): ProbedPacket {
    const packet: ProbedPacket = {
      name: this.name,
      isBuiltIn: this.isBuiltIn,
      direction: this.direction,
      count: this.count * scale,
      bytes: this.count * this.length * scale,
      time: this.handled === 0 ? 0 : this.time / this.handled,
      slowest: this.slowest,
      blocked: this.blocked,
      failures: this.failures,
      error: this.error,
      recent: isOpen ? this.recent.toReversed() : [],
    }

    this.count = 0
    this.sampled = 0
    this.measured = 0
    this.handled = 0
    this.time = 0
    this.slowest = 0
    this.blocked = 0
    return packet
  }
}
