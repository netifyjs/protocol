import { RingQueue } from '@netifyjs/netify'

/**
 * Serialises inbound arrivals while an async peer handler runs
 * @class
 */
export class SessionQueue {
  /**
   * Most arrivals queued behind an async peer handler
   */
  private static readonly limit: number = 64

  /**
   * Active async handlers running for this peer session
   */
  private work: number

  /**
   * Messages waiting behind an active async handler, or null
   */
  private queued: RingQueue<unknown> | null

  /**
   * Starts idle with no queued messages
   */
  public constructor() {
    this.work = 0
    this.queued = null
  }

  /**
   * Whether an async handler is running for this peer session
   */
  public get isBusy(): boolean {
    return this.work > 0
  }

  /**
   * Marks an async handler as running for this peer session
   */
  public beginWork(): void {
    this.work += 1
  }

  /**
   * Marks one running async handler finished for this peer session
   */
  public endWork(): void {
    if (this.work > 0) this.work -= 1
  }

  /**
   * Queues a message behind an in-flight async peer handler, false if full
   * @param message packet or event
   * @param force bypasses the cap for a final close event
   */
  public enqueue(message: unknown, force = false): boolean {
    const queue = this.queued ?? new RingQueue<unknown>()
    if (!force && queue.length >= SessionQueue.limit) return false

    queue.push(message)
    this.queued = queue
    return true
  }

  /**
   * Next message waiting behind an async peer handler, or undefined
   */
  public dequeue(): unknown {
    const queue = this.queued
    if (queue === null || queue.length === 0) return undefined

    const next = queue.shift()
    if (queue.length === 0) this.queued = null

    return next
  }
}
