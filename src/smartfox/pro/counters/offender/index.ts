/**
 * Who a count is kept against
 * @class
 */
export class Offender {
  /**
   * What every one of their counters starts with
   */
  private readonly prefix: string

  /**
   * @param prefix what every one of their counters starts with
   */
  private constructor(prefix: string) {
    this.prefix = prefix
  }

  /**
   * Someone known by the name they log in with
   * @param zone zone they broke a rule in
   * @param name the name they play under
   */
  public static named(zone: string, name: string): Offender {
    return new Offender(
      `${encodeURIComponent(zone)}:name:${encodeURIComponent(name)}`,
    )
  }

  /**
   * A guest, known by where they connect from
   * @param zone zone they broke a rule in
   * @param address where they connected from
   */
  public static addressed(zone: string, address: string): Offender {
    return new Offender(
      `${encodeURIComponent(zone)}:address:${encodeURIComponent(address)}`,
    )
  }

  /**
   * The key one of their counts is stored under
   * @param counter which of their counts
   */
  public counter(counter: string): string {
    return `${this.prefix}:${counter}`
  }
}
