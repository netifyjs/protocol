import { workerData } from 'node:worker_threads'

/**
 * What the filter process hands its watch
 */
export type SqlWatchData = {
  /**
   * Marks a thread as the watch
   */
  readonly role: string

  /**
   * Counter that's odd while a filter runs
   */
  readonly busy: Int32Array

  /**
   * Longest a filter may run, in ms
   */
  readonly limit: number
}

/**
 * Kills the filter process if a filter outlives its limit
 * @class
 */
export class SqlWatch {
  /**
   * Marks a thread as the watch
   */
  public static readonly ROLE: string = 'photon-sql-watch'

  /**
   * Counter that's odd while a filter runs
   */
  private readonly busy: Int32Array

  /**
   * Longest a filter may run, in ms
   */
  private readonly limit: number

  /**
   * @param data what the filter process handed over
   */
  private constructor(data: SqlWatchData) {
    this.busy = data.busy
    this.limit = data.limit
  }

  /**
   * Starts watching on a thread made for it
   * @param data whatever the thread was started with
   */
  public static main(data: unknown): void {
    if (typeof data !== 'object' || data === null) return
    if (!('role' in data) || data.role !== SqlWatch.ROLE) return

    new SqlWatch(data as SqlWatchData).run()
  }

  /**
   * Sleeps between filters and times each one
   */
  private run(): void {
    for (;;) {
      const turn = Atomics.load(this.busy, 0)
      if (turn % 2 === 0) {
        Atomics.wait(this.busy, 0, turn)
        continue
      }

      if (Atomics.wait(this.busy, 0, turn, this.limit) === 'timed-out') {
        process.kill(process.pid, 'SIGKILL')
      }
    }
  }
}

SqlWatch.main(workerData)
