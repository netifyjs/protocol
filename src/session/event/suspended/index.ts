/**
 * Raised for each player as the server stops
 * @class
 */
export class Suspended {
  /**
   * Clock time it happened, in ms
   */
  public readonly at: number

  /**
   * What to keep as JSON, or null
   */
  private kept: string | null

  /**
   * @param at clock time it happened, in ms
   */
  private constructor(at: number) {
    this.at = at
    this.kept = null
  }

  /**
   * An event stamped with the current time
   */
  public static now(): Suspended {
    return new Suspended(Date.now())
  }

  /**
   * What the app wants back later as JSON, or null
   */
  public get data(): string | null {
    return this.kept
  }

  /**
   * Keeps the session for the next server
   * @param data whatever brings the player back, as plain JSON
   */
  public keep(data: unknown): void {
    const json = JSON.stringify(data) as string | undefined
    if (json === undefined) throw new Error('Data is not JSON')

    this.kept = json
  }
}
