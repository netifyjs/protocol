/**
 * Handshake completion listener callback
 */
export type HandshakeListener = (
  version: number,
  features: readonly string[],
) => void
