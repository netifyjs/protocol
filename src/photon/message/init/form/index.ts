/**
 * The ways a client can introduce itself
 */
export const InitForm = {
  /**
   * The 41 byte block
   */
  CLASSIC: 0,

  /**
   * Text shaped like an HTTP request, with a token
   */
  HTTP: 1,

  /**
   * The binary block of version 3
   */
  BINARY: 2,

  /**
   * Nothing but the address of a WebSocket upgrade
   */
  UPGRADE: 3,
} as const

/**
 * One of the init forms
 */
export type InitFormId = (typeof InitForm)[keyof typeof InitForm]
