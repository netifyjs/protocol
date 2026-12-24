/**
 * One packet as it went by
 */
export type ProbedMessage = {
  /**
   * When it was, in ms since 1970
   */
  readonly at: number

  /**
   * Who sent it or got it
   */
  readonly who: string

  /**
   * Length in bytes, or null
   */
  readonly bytes: number | null

  /**
   * Each field and its value as text
   */
  readonly fields: readonly (readonly [name: string, value: string])[]
}

/**
 * One packet class going one way in a second
 */
export type ProbedPacket = {
  /**
   * Name of the class
   */
  readonly name: string

  /**
   * Whether the library uses it for itself
   */
  readonly isBuiltIn: boolean

  /**
   * Whether the server receives or sends it
   */
  readonly direction: 'in' | 'out'

  /**
   * Packets a second, counted for each player who got one
   */
  readonly count: number

  /**
   * Bytes a second
   */
  readonly bytes: number

  /**
   * Usual time in the handler in ms
   */
  readonly time: number

  /**
   * Longest time in the handler in ms
   */
  readonly slowest: number

  /**
   * Longest time a handler held everyone up in ms
   */
  readonly blocked: number

  /**
   * Times the handler threw
   */
  readonly failures: number

  /**
   * Last error message, or null
   */
  readonly error: string | null

  /**
   * Latest ones, newest first
   */
  readonly recent: readonly ProbedMessage[]
}
