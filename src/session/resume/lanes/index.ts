import type { ReliablePeer } from '@netifyjs/netify'

import type { LaneMode } from '../mode/index.ts'

/**
 * Works out how each lane of a peer is kept track of
 * @class
 */
export class LaneModes {
  /**
   * Prevents instantiation
   */
  private constructor() {
    return
  }

  /**
   * How packets on a lane are kept track of
   * @param peer the peer
   * @param lane lane number
   */
  public static of(peer: ReliablePeer, lane: number): LaneMode {
    const delivery = peer.deliveryOf(lane)
    if (delivery === 'reliable-ordered') return 'counted'
    if (delivery === 'reliable-unordered') return 'numbered'

    return 'loose'
  }

  /**
   * Picks an ordered lane for built-in packets
   * @param peer the peer
   * @param preferred lane to use if it's ordered
   */
  public static control(peer: ReliablePeer, preferred: number): number {
    if (LaneModes.of(peer, preferred) === 'counted') return preferred

    for (let lane = 0; lane < peer.laneCount; lane++) {
      if (LaneModes.of(peer, lane) === 'counted') return lane
    }

    return preferred
  }

  /**
   * First lane that never waits for a lost packet, or null
   * @param peer the peer
   */
  public static loose(peer: ReliablePeer): number | null {
    let sequenced: number | null = null
    for (let lane = 0; lane < peer.laneCount; lane++) {
      const delivery = peer.deliveryOf(lane)
      if (delivery === 'unreliable') return lane
      if (delivery === 'unreliable-sequenced') sequenced ??= lane
    }

    return sequenced
  }
}
