import type { Channel } from '@netifyjs/netify'

/**
 * Finds sessions by their token or their user id
 */
export type SessionLookup = {
  /**
   * Switches a session's encryption on and gives its key, or null
   * @param token what the handshake response carried
   */
  secure(token: string): Promise<string | null>

  /**
   * The connection a logged in user is on, or null
   * @param id their user id
   */
  byUser(id: number): Channel | null
}
