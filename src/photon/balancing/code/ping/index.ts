/**
 * Numbers of the region ping a client sends to a Master's UDP port
 */
export const RegionPing = {
  /**
   * Bytes in a ping and in its echo
   */
  LENGTH: 13,

  /**
   * Value of every byte but the last
   */
  FILLER: 0x7d,

  /**
   * Pings a client sends per region
   */
  ATTEMPTS: 5,

  /**
   * How long a client waits for one echo, in ms
   */
  TIMEOUT: 800,

  /**
   * Round trip a client records for a silent region, in ms
   */
  FAILED: 4000,
} as const
