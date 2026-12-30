import type { ResumeCarrier } from '../carrier/index.ts'

/**
 * Keeps one address from filling up on dropped sessions
 * @class
 */
export class ResumeCrowds {
  /**
   * Most dropped sessions from one address
   */
  private readonly limit: number

  /**
   * Dropped sessions by address, oldest first
   */
  private readonly crowds: Map<string, Set<ResumeCarrier>>

  /**
   * Address each one dropped from
   */
  private readonly homes: Map<ResumeCarrier, string>

  /**
   * @param limit most dropped sessions from one address
   */
  public constructor(limit: number) {
    this.limit = limit
    this.crowds = new Map<string, Set<ResumeCarrier>>()
    this.homes = new Map<ResumeCarrier, string>()
  }

  /**
   * Counts a session that dropped
   * @param carrier the session
   * @param address where it came from
   */
  public add(carrier: ResumeCarrier, address: string): void {
    const crowd = this.crowds.get(address) ?? new Set<ResumeCarrier>()
    crowd.add(carrier)
    this.crowds.set(address, crowd)
    this.homes.set(carrier, address)
  }

  /**
   * Stops counting a session
   * @param carrier the session
   */
  public delete(carrier: ResumeCarrier): void {
    const address = this.homes.get(carrier)
    if (address === undefined) return

    this.homes.delete(carrier)
    const crowd = this.crowds.get(address)
    crowd?.delete(carrier)
    if (crowd?.size === 0) this.crowds.delete(address)
  }

  /**
   * Session that has to make room at an address, or null
   * @param address where another one drops
   */
  public least(address: string): ResumeCarrier | null {
    const crowd = this.crowds.get(address)
    if (crowd === undefined || crowd.size < this.limit) return null

    let oldest: ResumeCarrier | null = null
    for (const carrier of crowd) {
      if (carrier.session.user === null) return carrier

      oldest ??= carrier
    }

    return oldest
  }
}
