/**
 * Encrypts and checks whole datagrams of one connection
 */
export type DatagramSeal = {
  /**
   * The bytes that follow the clear header of an encrypted datagram
   * @param header the seven clear bytes
   * @param block command count, sent time and commands
   */
  seal(header: Uint8Array, block: Uint8Array): Uint8Array

  /**
   * The block inside an encrypted datagram, or null
   * @param datagram everything that arrived, clear header included
   */
  open(datagram: Uint8Array): Uint8Array | null
}
