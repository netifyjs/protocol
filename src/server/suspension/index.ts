import { Suspended } from '../../session/event/index.ts'
import type { ResumeCarrier } from '../../session/resume/carrier/index.ts'
import type { ResumeTerms } from '../../session/resume/terms/index.ts'
import type { StoredSession } from '../../session/store/index.ts'

/**
 * A session and what the app wants to keep of it
 */
type SuspendedSession = {
  /**
   * The session
   */
  readonly carrier: ResumeCarrier

  /**
   * What the app was asked
   */
  readonly event: Suspended
}

/**
 * Moves every session from a stopping server into its store
 * @class
 */
export class Suspension {
  /**
   * Time between looks at running handlers in ms
   */
  private static readonly patience: number = 5

  /**
   * Sessions of the server
   */
  private readonly terms: ResumeTerms

  /**
   * End of the wait for handlers
   */
  private readonly deadline: number

  /**
   * @param terms sessions of the server
   * @param timeout how long handlers get in ms
   */
  public constructor(terms: ResumeTerms, timeout: number) {
    this.terms = terms
    this.deadline = performance.now() + timeout
  }

  /**
   * Stores what can be stored and hangs up on those players
   */
  public async run(): Promise<number> {
    const { terms } = this
    const carriers = [...terms.all()]
    for (const carrier of carriers) carrier.halt()
    await this.settle(carriers)

    const asked = carriers
      .filter((carrier): boolean => carrier.canSuspend)
      .map((carrier): SuspendedSession => Suspension.ask(carrier))
    await this.settle(carriers)

    const leaving: ResumeCarrier[] = []
    const records: StoredSession[] = []
    for (const { carrier, event } of asked) {
      if (event.data === null || !carrier.canSuspend) continue

      try {
        records.push(terms.pack(carrier, event.data))
      } catch (cause) {
        Suspension.report(carrier, cause)
        continue
      }

      carrier.depart()
      leaving.push(carrier)
    }

    try {
      await terms.keep(records)
    } finally {
      for (const carrier of leaving) carrier.seat.close()
    }

    return records.length
  }

  /**
   * Asks the app what to keep of a session
   * @param carrier the session
   */
  private static ask(carrier: ResumeCarrier): SuspendedSession {
    const event = Suspended.now()
    try {
      carrier.tell(event)
    } catch (cause) {
      Suspension.report(carrier, cause)
    }

    return { carrier, event }
  }

  /**
   * Passes trouble with one session on to its connection
   * @param carrier the session
   * @param cause what went wrong
   */
  private static report(carrier: ResumeCarrier, cause: unknown): void {
    carrier.session.channel.pipeline.fireExceptionCaught(
      new Error('Suspend failed', { cause }),
    )
  }

  /**
   * Waits for running handlers
   * @param carriers sessions they may be running for
   */
  private async settle(carriers: readonly ResumeCarrier[]): Promise<void> {
    while (
      performance.now() < this.deadline &&
      carriers.some((carrier): boolean => carrier.isBusy)
    ) {
      await new Promise<void>((resolve): void => {
        setTimeout(resolve, Suspension.patience)
      })
    }
  }
}
