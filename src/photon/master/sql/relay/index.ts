import { type MessagePort, workerData } from 'node:worker_threads'

import { SqlHost } from '../host/index.ts'
import type { SqlCommand, SqlReply } from '../wire/index.ts'

/**
 * What the Master hands the relay thread
 */
export type SqlRelayData = {
  /**
   * Marks a thread as the relay
   */
  readonly role: string

  /**
   * Reply counter, process id and exit flag the Master reads
   */
  readonly signal: Int32Array

  /**
   * Carries commands in and replies out
   */
  readonly port: MessagePort

  /**
   * Path of the script the filter process runs
   */
  readonly script: string

  /**
   * Column count, filter cache size and budget in ms
   */
  readonly options: readonly number[]
}

/**
 * Passes commands to the filter process while the Master's thread waits
 * @class
 */
export class SqlRelay {
  /**
   * Marks a thread as the relay
   */
  public static readonly ROLE: string = 'photon-sql-relay'

  /**
   * Slot that counts replies
   */
  public static readonly REPLIES: number = 0

  /**
   * Slot with the id of the filter process
   */
  public static readonly PROCESS: number = 1

  /**
   * Slot that's set once the filter process is gone
   */
  public static readonly GONE: number = 2

  /**
   * How many slots there are
   */
  public static readonly SLOTS: number = 3

  /**
   * What the Master handed over
   */
  private readonly data: SqlRelayData

  /**
   * @param data what the Master handed over
   */
  private constructor(data: SqlRelayData) {
    this.data = data
  }

  /**
   * Starts relaying on a thread made for it
   * @param data whatever the thread was started with
   */
  public static main(data: unknown): void {
    if (typeof data !== 'object' || data === null) return
    if (!('role' in data) || data.role !== SqlRelay.ROLE) return

    new SqlRelay(data as SqlRelayData).start()
  }

  /**
   * Starts the filter process and wires it to the Master
   */
  private start(): void {
    const { signal, port, script, options } = this.data

    const child = Bun.spawn(
      [process.execPath, script, SqlHost.FLAG, ...options.map<string>(String)],
      {
        /**
         * Keeps bigint and bytes intact
         */
        serialization: 'advanced',
        /**
         * Shows what the process prints
         */
        stdio: ['ignore', 'inherit', 'inherit'],
        /**
         * Hands a reply to the Master and wakes it
         * @param reply what the process answered
         */
        ipc: (reply: SqlReply): void => {
          port.postMessage(reply)
          SqlRelay.wake(signal)
        },
        /**
         * Tells the Master the process is gone
         */
        onExit: (): void => {
          Atomics.store(signal, SqlRelay.GONE, 1)
          SqlRelay.wake(signal)
        },
      },
    )
    Atomics.store(signal, SqlRelay.PROCESS, child.pid)
    Atomics.notify(signal, SqlRelay.PROCESS)

    port.on('message', (command: SqlCommand): void => {
      child.send(command)
    })
  }

  /**
   * Wakes the Master's thread
   * @param signal slots the Master waits on
   */
  private static wake(signal: Int32Array): void {
    Atomics.add(signal, SqlRelay.REPLIES, 1)
    Atomics.notify(signal, SqlRelay.REPLIES)
  }
}

SqlRelay.main(workerData)
