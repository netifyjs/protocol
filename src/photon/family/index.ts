import type { Channel } from '@netifyjs/netify'

import { PhotonPeer } from '../message/peer/index.ts'

/**
 * Which kind of address a client reached the server on
 * @class
 */
export class AddressFamily {
  /**
   * Whether the client came in over IPv6
   */
  public readonly ipv6: boolean

  /**
   * Whether the client sits behind an IPv6 to IPv4 bridge
   */
  public readonly bridged: boolean

  /**
   * @param ipv6 whether the client came in over IPv6
   * @param bridged whether the client sits behind an IPv6 to IPv4 bridge
   */
  private constructor(ipv6: boolean, bridged: boolean) {
    this.ipv6 = ipv6
    this.bridged = bridged
  }

  /**
   * The family of one connection
   * @param channel the connection
   */
  public static of(channel: Channel): AddressFamily {
    const remote = channel.remoteAddress
    const mapped = remote.toLowerCase().startsWith('::ffff:')
    const ipv6 = remote.includes(':') && !mapped
    const claimed = PhotonPeer.of(channel)?.init?.ipv6 ?? false

    return new AddressFamily(ipv6, claimed && !ipv6)
  }
}
