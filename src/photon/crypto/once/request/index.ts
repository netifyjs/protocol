/**
 * The parts of an authenticate once request that decide encryption
 */
export type OnceRequest = {
  /**
   * Transport the client uses for the next server
   */
  readonly expectedProtocol: number

  /**
   * Encryption mode the client asks for
   */
  readonly encryptionMode: number
}
