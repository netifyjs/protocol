import type { Session } from '../../session/client/session/index.ts'

/**
 * Hangs up on clients that never finish the handshake
 * @class
 */
export class HandshakeDeadline {
  /**
   * Milliseconds a handshake may take by default
   */
  public static readonly defaultTimeout: number = 10_000

  /**
   * Longest gap between two looks in ms
   */
  private static readonly gap: number = 1000

  /**
   * Extra time in ms for looking up a session
   */
  private static readonly patience: number = 30_000

  /**
   * Milliseconds a handshake may take
   */
  private readonly timeout: number

  /**
   * When each session has to be done, soonest first
   */
  private readonly waiting: Map<Session, number>

  /**
   * Fires for the next look, or null
   */
  private timer: ReturnType<typeof setTimeout> | null

  /**
   * @param timeout milliseconds a handshake may take
   */
  public constructor(timeout: number) {
    this.timeout = timeout
    this.waiting = new Map<Session, number>()
    this.timer = null
  }

  /**
   * How many sessions it keeps an eye on
   */
  public get size(): number {
    return this.waiting.size
  }

  /**
   * Starts the clock on a new connection
   * @param session its session
   */
  public add(session: Session): void {
    this.waiting.set(session, performance.now() + this.timeout)
    if (this.timer === null) this.arm()
  }

  /**
   * Stops the clock on everyone
   */
  public close(): void {
    this.waiting.clear()
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  /**
   * Plans the next look
   */
  private arm(): void {
    const wait = Math.min(HandshakeDeadline.gap, Math.ceil(this.timeout / 4))
    this.timer = setTimeout((): void => {
      this.look()
    }, wait)
  }

  /**
   * Lets go of whoever is done and hangs up on whoever is late
   */
  private look(): void {
    this.timer = null
    const now = performance.now()
    for (const [session, until] of this.waiting) {
      const { waiting, internals } = session
      const isOpen = session.active && !internals.refused
      const isDone = !waiting && !internals.settling
      const extra = internals.searching ? HandshakeDeadline.patience : 0
      if (isOpen && !isDone && until + extra > now) continue

      this.waiting.delete(session)
      if (isOpen && !isDone) HandshakeDeadline.hangUp(session)
    }

    if (this.waiting.size > 0) this.arm()
  }

  /**
   * Closes a connection that took too long
   * @param session its session
   */
  private static hangUp(session: Session): void {
    session.internals.refuse()
    void session.close()
    session.channel.pipeline.fireExceptionCaught(
      new Error('Handshake timed out'),
    )
  }
}
