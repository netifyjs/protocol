import { AppStatsEvent } from '../../../balancing/packet/event/stats/app/index.ts'
import type { Timers } from '../../../timers/index.ts'
import type { GameServerContext } from '../../context/index.ts'
import type { MasterPeer } from '../../peer/index.ts'

/**
 * Counts players and games and tells every client about changes
 * @class
 */
export class ApplicationStats {
  /**
   * Clients connected to the Master
   */
  private masterPeers: number

  /**
   * Players the Game Servers report
   */
  private peers: number

  /**
   * Games the Game Servers report
   */
  private games: number

  /**
   * Everyone who gets the counters
   */
  private readonly subscribers: Set<MasterPeer>

  /**
   * Wait before changed counters go out in ms, 0 or less for never
   */
  private readonly interval: number

  /**
   * Holds the publish timer
   */
  private readonly timers: Timers

  /**
   * Sends the counters once it fires, or null
   */
  private publishing: Timer | null

  /**
   * @param interval wait before changed counters go out in ms
   * @param timers holds the publish timer
   */
  public constructor(interval: number, timers: Timers) {
    this.masterPeers = 0
    this.peers = 0
    this.games = 0
    this.subscribers = new Set<MasterPeer>()
    this.interval = interval
    this.timers = timers
    this.publishing = null
  }

  /**
   * Counts a client in and sends it the counters
   * @param peer who connected
   */
  public connected(peer: MasterPeer): void {
    this.masterPeers += 1
    this.changed()

    if (this.interval <= 0) return
    this.subscribers.add(peer)
    peer.send(this.event())
  }

  /**
   * Counts a client out
   * @param peer who disconnected
   */
  public disconnected(peer: MasterPeer): void {
    this.masterPeers -= 1
    this.changed()
    this.subscribers.delete(peer)
  }

  /**
   * Takes the counts a Game Server reports
   * @param server who's reporting
   * @param peers players on it
   * @param games games on it
   */
  public report(server: GameServerContext, peers: number, games: number): void {
    if (peers === server.peerCount && games === server.gameCount) return

    this.peers += peers - server.peerCount
    this.games += games - server.gameCount
    server.peerCount = peers
    server.gameCount = games
    this.changed()
  }

  /**
   * Arms the one-shot timer that sends the counters
   */
  private changed(): void {
    if (this.interval <= 0 || this.publishing !== null) return
    if (this.subscribers.size === 0) return

    this.publishing = this.timers.after(this.interval, (): void => {
      this.publishing = null

      const event = this.event()
      for (const peer of this.subscribers) {
        peer.send(event)
      }
    })
  }

  /**
   * The counters as an event
   */
  private event(): AppStatsEvent {
    return AppStatsEvent.of(this.peers, this.games, this.masterPeers)
  }
}
