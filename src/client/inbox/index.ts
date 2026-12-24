import type { SchemaType } from '../../schema/index.ts'

/**
 * Settings for a client inbox
 */
export type ClientInboxOptions = {
  /**
   * Most packets to keep, 1024 by default
   */
  readonly limit?: number
}

/**
 * Settings for one wait on an inbox
 */
export type InboxWaitOptions<P> = {
  /**
   * Milliseconds to wait, 5000 by default
   */
  readonly timeout?: number

  /**
   * Calls the wait off
   */
  readonly signal?: AbortSignal

  /**
   * Picks out the packet to wait for
   * @param packet candidate packet
   */
  readonly where?: (packet: P) => boolean
}

/**
 * Someone waiting for a packet
 */
type Waiter = {
  /**
   * Whether a packet is the one
   * @param packet candidate packet
   */
  readonly matches: (packet: object) => boolean

  /**
   * Hands the packet over
   * @param packet packet that matched
   */
  readonly resolve: (packet: object) => void

  /**
   * Ends the wait with an error
   * @param error what went wrong
   */
  readonly reject: (error: Error) => void
}

/**
 * Keeps packets for whoever asks for them
 * @class
 */
export class ClientInbox {
  /**
   * Packets kept by default
   */
  private static readonly defaultLimit: number = 1024

  /**
   * Milliseconds a wait takes by default
   */
  private static readonly defaultTimeout: number = 5000

  /**
   * Most packets to keep
   */
  private readonly limit: number

  /**
   * Lets the client forget this inbox
   */
  private readonly release: () => void

  /**
   * Packets nobody asked for yet
   */
  private readonly packets: object[]

  /**
   * Everyone still waiting
   */
  private readonly waiters: Set<Waiter>

  /**
   * Why nothing more is coming, or null
   */
  private ended: Error | null

  /**
   * @param options size limit
   * @param release lets the client forget this inbox
   */
  public constructor(options: ClientInboxOptions, release: () => void) {
    const limit = options.limit ?? ClientInbox.defaultLimit
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error('Inbox limit is invalid')
    }

    this.limit = limit
    this.release = release
    this.packets = []
    this.waiters = new Set<Waiter>()
    this.ended = null
  }

  /**
   * How many packets are waiting
   */
  public get size(): number {
    return this.packets.length
  }

  /**
   * The oldest packet of a class
   * @param type packet class to wait for
   * @param options timeout, signal and filter
   */
  public next<P extends object>(
    type: SchemaType<P>,
    options: InboxWaitOptions<P> = {},
  ): Promise<P> {
    const { where, signal } = options
    const wanted: unknown = type
    const matches = (packet: object): boolean =>
      packet.constructor === wanted && (where?.(packet as P) ?? true)

    const index = this.packets.findIndex(matches)
    if (index !== -1)
      return Promise.resolve(this.packets.splice(index, 1)[0] as P)

    const timeout = options.timeout ?? ClientInbox.defaultTimeout
    const refusal = this.refusal(timeout, signal)
    if (refusal !== null) return Promise.reject(refusal)

    return this.wait<P>(matches, timeout, signal ?? null)
  }

  /**
   * Throws away what's waiting
   */
  public clear(): void {
    this.packets.length = 0
  }

  /**
   * Stops keeping packets
   */
  public close(): void {
    this.packets.length = 0
    this.end(new Error('Inbox is closed'))
  }

  /**
   * Takes in a packet
   * @param packet decoded packet
   */
  public push(packet: object): void {
    for (const waiter of this.waiters) {
      if (!waiter.matches(packet)) continue

      waiter.resolve(packet)
      return
    }

    if (this.packets.length >= this.limit) {
      this.packets.length = 0
      this.end(new Error('Inbox is full'))
      return
    }

    this.packets.push(packet)
  }

  /**
   * Fails everyone waiting
   * @param error why nothing more is coming
   */
  public end(error: Error): void {
    if (this.ended !== null) return

    this.ended = error
    this.release()
    for (const waiter of [...this.waiters]) waiter.reject(error)
  }

  /**
   * Waits for a packet that isn't here yet
   * @param matches whether a packet is the one
   * @param timeout milliseconds to wait
   * @param signal calls the wait off, or null
   */
  private wait<P>(
    matches: (packet: object) => boolean,
    timeout: number,
    signal: AbortSignal | null,
  ): Promise<P> {
    const deferred = Promise.withResolvers<P>()
    const settle = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      this.waiters.delete(waiter)
    }

    const waiter: Waiter = {
      matches,
      /**
       * Hands the packet over
       * @param packet packet that matched
       */
      resolve: (packet: object): void => {
        settle()
        deferred.resolve(packet as P)
      },
      /**
       * Ends the wait with an error
       * @param error what went wrong
       */
      reject: (error: Error): void => {
        settle()
        deferred.reject(error)
      },
    }

    const abort = (): void => {
      waiter.reject(ClientInbox.reasonOf(signal))
    }

    const timer = setTimeout((): void => {
      waiter.reject(new Error('Packet did not arrive'))
    }, timeout)

    signal?.addEventListener('abort', abort)
    this.waiters.add(waiter)
    return deferred.promise
  }

  /**
   * Why a wait can't start, or null
   * @param timeout milliseconds to wait
   * @param signal calls the wait off
   */
  private refusal(
    timeout: number,
    signal: AbortSignal | undefined,
  ): Error | null {
    if (this.ended !== null) return this.ended
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 2 ** 31 - 1) {
      return new Error('Timeout is invalid')
    }

    return signal?.aborted === true ? ClientInbox.reasonOf(signal) : null
  }

  /**
   * Turns an abort into an error
   * @param signal signal that fired, or null
   */
  private static reasonOf(signal: AbortSignal | null): Error {
    const reason: unknown = signal?.reason
    return reason instanceof Error ? reason : new Error('Wait aborted')
  }
}
