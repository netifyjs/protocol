import {
  type FloodCounter,
  FloodFilter,
  type FloodFilterConfig,
} from '../index.ts'

/**
 * A verdict the gate reached for one request
 */
type Ticket = {
  /**
   * Counts of the user it's for
   */
  readonly counters: Map<string, FloodCounter>

  /**
   * Name of the request
   */
  readonly request: string

  /**
   * Whether the counter store saw too many
   */
  readonly flooding: boolean
}

/**
 * Holds limited requests back for the gate to count in a store
 * @class
 */
export class SharedFloodFilter extends FloodFilter {
  /**
   * Request held back for the gate, or null
   */
  private asked: string | null

  /**
   * Verdict for the request the gate is letting back in, or null
   */
  private ticket: Ticket | null

  /**
   * @param config how request flooding is dealt with
   */
  public constructor(config: FloodFilterConfig) {
    super(config)

    this.asked = null
    this.ticket = null
  }

  /**
   * Whether a request is held back for the gate
   */
  public get waiting(): boolean {
    return this.asked !== null
  }

  /**
   * Whether a request is too many or still has to be counted
   * @param counters the user's own counts
   * @param request name of the request
   * @param now clock time in ms
   */
  public override floods(
    counters: Map<string, FloodCounter>,
    request: string,
    now: number = Date.now(),
  ): boolean {
    const ticket = this.ticket
    if (ticket?.counters === counters && ticket.request === request) {
      this.ticket = null

      return super.floods(counters, request, now) || ticket.flooding
    }

    if (this.limit(request) === null) return false

    this.asked = request
    return true
  }

  /**
   * Hands the gate the request that was held back, or null
   */
  public take(): string | null {
    const request = this.asked
    this.asked = null

    return request
  }

  /**
   * Lets a counted request back in with its verdict
   * @param counters counts of the user it's for
   * @param request name of the request
   * @param flooding whether the counter store saw too many
   */
  public admit(
    counters: Map<string, FloodCounter>,
    request: string,
    flooding: boolean,
  ): void {
    this.ticket = { counters, request, flooding }
  }

  /**
   * Withdraws a verdict nobody used
   */
  public revoke(): void {
    this.ticket = null
  }
}
