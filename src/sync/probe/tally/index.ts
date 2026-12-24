import { WebSocketChannel } from '@netifyjs/netify'

import type { Sightline } from '../../world/sightline/index.ts'
import type { ProbedPlayer } from '../report/index.ts'

/**
 * What one player was sent
 * @class
 */
export class PlayerTally {
  /**
   * Number the probe knows them by
   */
  public readonly key: number

  /**
   * Their view
   */
  public readonly sightline: Sightline

  /**
   * What to call them
   */
  private readonly name: string

  /**
   * Bytes since the last report
   */
  private bytes: number

  /**
   * Frames since the last report
   */
  private frames: number

  /**
   * @param key number the probe knows them by
   * @param sightline their view
   * @param name what to call them
   */
  public constructor(key: number, sightline: Sightline, name: string) {
    this.key = key
    this.sightline = sightline
    this.name = name
    this.bytes = 0
    this.frames = 0
  }

  /**
   * Counts a frame
   * @param bytes how long it was
   */
  public add(bytes: number): void {
    this.bytes += bytes
    this.frames += 1
  }

  /**
   * Hands over the counts and starts again
   * @param scale what to multiply counts by
   */
  public take(scale: number): ProbedPlayer {
    const { session } = this.sightline
    const { peer, channel } = session
    const link = channel instanceof WebSocketChannel ? 'websocket' : 'tcp'
    const state = peer?.snapshot() ?? null

    const player: ProbedPlayer = {
      key: this.key,
      name: this.name,
      entity: this.sightline.centre?.id ?? null,
      link: peer === null ? link : 'udp',
      sees: this.sightline.size,
      bytes: this.bytes * scale,
      frames: this.frames * scale,
      rtt: state?.rtt ?? null,
      waiting: state?.queued ?? channel.pendingBytes,
    }

    this.bytes = 0
    this.frames = 0
    return player
  }
}
