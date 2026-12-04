/* eslint-disable @typescript-eslint/no-extraneous-class */
/**
 * Finds ports nobody is using
 * @class
 */
export class Harbour {
  /**
   * Runs of ports already handed out
   */
  private static readonly rows: [number, number][] = []

  /**
   * A free loopback port
   */
  public static free(): number {
    const listener = Bun.listen({
      /**
       * Loopback only
       */
      hostname: '127.0.0.1',
      /**
       * Whatever the system has spare
       */
      port: 0,
      /**
       * Nothing ever connects
       */
      socket: {
        /**
         * Nothing to read
         */
        data(): void {
          return
        },
      },
    })
    const port = listener.port
    listener.stop(true)

    return port
  }

  /**
   * Several free loopback ports in a row
   * @param count how many
   */
  public static row(count: number): number {
    for (;;) {
      const first = Harbour.free()
      if (first + count >= 65_536 || Harbour.taken(first, count)) continue
      if (!Harbour.spare(first + 1, count - 1)) continue

      Harbour.rows.push([first, first + count])
      return first
    }
  }

  /**
   * Whether a run of ports overlaps one already handed out
   * @param first lowest port
   * @param count how many
   */
  private static taken(first: number, count: number): boolean {
    return Harbour.rows.some(
      ([from, to]: readonly [number, number]): boolean =>
        first < to && first + count > from,
    )
  }

  /**
   * Whether a run of ports can be bound
   * @param first lowest port
   * @param count how many
   */
  public static spare(first: number, count: number): boolean {
    for (let port = first; port < first + count; port++) {
      try {
        Bun.listen({
          /**
           * Loopback only
           */
          hostname: '127.0.0.1',
          /**
           * The one being tried
           */
          port,
          /**
           * Nothing ever connects
           */
          socket: {
            /**
             * Nothing to read
             */
            data(): void {
              return
            },
          },
        }).stop(true)
      } catch {
        return false
      }
    }

    return true
  }
}
