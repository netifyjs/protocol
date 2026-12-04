/**
 * Why a request to an authentication service didn't get an answer
 */
export const QueueStatus = {
  /**
   * Too many requests were waiting
   */
  QUEUE_FULL: 'QueueFull',

  /**
   * The request waited too long for its turn
   */
  QUEUE_TIMEOUT: 'QueueTimeout',

  /**
   * The service failed too often
   */
  OFFLINE: 'Offline',

  /**
   * The service took too long
   */
  REQUEST_TIMEOUT: 'RequestTimeout',

  /**
   * The request failed
   */
  ERROR: 'Error',
} as const

/**
 * One of the queue statuses
 */
export type QueueStatusName = (typeof QueueStatus)[keyof typeof QueueStatus]

/**
 * Limits of a request queue
 */
export type RequestQueueOptions = {
  /**
   * Requests that run at once, 50 by default
   */
  readonly concurrency?: number

  /**
   * Requests that may wait, 5000 by default
   */
  readonly capacity?: number

  /**
   * Longest wait for a turn in ms, 20000 by default
   */
  readonly queueTimeout?: number

  /**
   * Time a failing service is left alone in ms, 60000 by default
   */
  readonly reconnectInterval?: number

  /**
   * Errors in a row before the queue goes offline, 10 by default
   */
  readonly maxErrors?: number

  /**
   * Timeouts in a row before the queue goes offline, 10 by default
   */
  readonly maxTimeouts?: number

  /**
   * Reads the clock in ms
   */
  readonly clock?: () => number
}

/**
 * A request waiting for its turn
 */
type Waiter = {
  /**
   * Tells the request how the wait ended
   */
  readonly settle: (status: QueueStatusName | null) => void

  /**
   * Ends the wait after too long
   */
  readonly timer: Timer
}

/**
 * Limits how hard one authentication service is hit
 * @class
 */
export class RequestQueue {
  /**
   * Requests that run at once
   */
  private readonly concurrency: number

  /**
   * Requests that may wait
   */
  private readonly capacity: number

  /**
   * Longest wait for a turn in ms
   */
  private readonly queueTimeout: number

  /**
   * Time a failing service is left alone in ms
   */
  private readonly reconnectInterval: number

  /**
   * Errors in a row before the queue goes offline
   */
  private readonly maxErrors: number

  /**
   * Timeouts in a row before the queue goes offline
   */
  private readonly maxTimeouts: number

  /**
   * Reads the clock in ms
   */
  private readonly clock: () => number

  /**
   * Requests waiting for a turn, oldest first
   */
  private readonly waiting: Waiter[]

  /**
   * Requests running now
   */
  private running: number

  /**
   * Errors since the last answer
   */
  private errors: number

  /**
   * Timeouts since the last answer
   */
  private timeouts: number

  /**
   * Clock time the queue went offline in ms, or null
   */
  private offlineSince: number | null

  /**
   * @param options limits, the stock ones by default
   */
  public constructor(options: RequestQueueOptions = {}) {
    this.concurrency = options.concurrency ?? 50
    this.capacity = options.capacity ?? 5000
    this.queueTimeout = options.queueTimeout ?? 20_000
    this.reconnectInterval = options.reconnectInterval ?? 60_000
    this.maxErrors = options.maxErrors ?? 10
    this.maxTimeouts = options.maxTimeouts ?? 10
    this.clock = options.clock ?? Date.now
    this.waiting = []
    this.running = 0
    this.errors = 0
    this.timeouts = 0
    this.offlineSince = null
  }

  /**
   * Waits for a turn and says why there is none, or null
   */
  public enter(): Promise<QueueStatusName | null> {
    if (this.offline()) {
      return Promise.resolve<QueueStatusName | null>(QueueStatus.OFFLINE)
    }

    if (this.running < this.concurrency) {
      this.running += 1
      return Promise.resolve<QueueStatusName | null>(null)
    }

    if (this.waiting.length >= this.capacity) {
      return Promise.resolve<QueueStatusName | null>(QueueStatus.QUEUE_FULL)
    }

    return new Promise<QueueStatusName | null>(
      (settle: (status: QueueStatusName | null) => void): void => {
        const timer = setTimeout((): void => {
          this.forget(timer)
          settle(QueueStatus.QUEUE_TIMEOUT)
        }, this.queueTimeout)

        timer.unref()
        this.waiting.push({
          /**
           * Lets the request through
           */
          settle,
          /**
           * Gives up on the wait
           */
          timer,
        })
      },
    )
  }

  /**
   * Gives a turn back
   * @param outcome how the request failed, or null
   */
  public leave(outcome: QueueStatusName | null): void {
    this.running -= 1
    this.count(outcome)

    if (this.errors >= this.maxErrors || this.timeouts >= this.maxTimeouts) {
      this.disconnect()
      return
    }

    const next = this.waiting.shift()
    if (next === undefined) return

    clearTimeout(next.timer)
    this.running += 1
    next.settle(null)
  }

  /**
   * Whether the service is being left alone
   */
  private offline(): boolean {
    if (this.offlineSince === null) return false
    if (this.clock() - this.offlineSince < this.reconnectInterval) return true

    this.offlineSince = null
    this.errors = 0
    this.timeouts = 0
    return false
  }

  /**
   * Keeps score of failures in a row
   * @param outcome how the request failed, or null
   */
  private count(outcome: QueueStatusName | null): void {
    if (outcome === null) {
      this.errors = 0
      this.timeouts = 0
      return
    }

    if (outcome === QueueStatus.REQUEST_TIMEOUT) this.timeouts += 1
    else this.errors += 1
  }

  /**
   * Goes offline and turns everyone waiting away
   */
  private disconnect(): void {
    this.offlineSince = this.clock()

    for (const waiter of this.waiting.splice(0)) {
      clearTimeout(waiter.timer)
      waiter.settle(QueueStatus.OFFLINE)
    }
  }

  /**
   * Drops the request a timer belongs to
   * @param timer timer that fired
   */
  private forget(timer: Timer): void {
    const index = this.waiting.findIndex(
      (waiter: Waiter): boolean => waiter.timer === timer,
    )
    if (index !== -1) this.waiting.splice(index, 1)
  }
}
