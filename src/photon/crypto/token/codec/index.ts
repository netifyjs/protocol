import type { AuthToken } from '../record/index.ts'

/**
 * Turns tokens into the opaque text clients echo and back
 */
export type TokenCodec = {
  /**
   * A token as text only the servers can read
   * @param token what to seal
   */
  seal(token: AuthToken): string

  /**
   * The token behind a text, or null
   * @param text what a client sent back
   */
  open(text: string): AuthToken | null
}
