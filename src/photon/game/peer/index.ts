import { AttributeKey, type Channel } from '@netifyjs/netify'
import type { AuthToken } from '../../crypto/token/record/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import { CallMeter } from '../../rpc/meter/index.ts'
import type { Alarm, Clock } from '../clock/index.ts'
import type { Room } from '../room/index.ts'
import { JoinStage, type JoinStageId } from '../stage/index.ts'

/**
 * One client connected to a Game Server
 * @class
 */
export class GamePeer {
  /**
   * Where a connection keeps its peer
   */
  private static readonly key: AttributeKey<GamePeer> =
    new AttributeKey<GamePeer>('netify:protocol:photon:game:peer')

  /**
   * The connection underneath
   */
  public readonly channel: Channel

  /**
   * What the client proved about itself, or null
   */
  public token: AuthToken | null

  /**
   * Whether an init request brought the token
   */
  public admitted: boolean

  /**
   * How far its join got
   */
  public stage: JoinStageId

  /**
   * Room it holds on to, or null
   */
  public room: Room | null

  /**
   * Leave reason the server gave for dropping it, or null
   */
  public reason: number | null

  /**
   * Clock time of its last data in ms
   */
  public touched: number

  /**
   * Clock time of its last operation in ms
   */
  public operated: number

  /**
   * Counts its WebRPC calls
   */
  public readonly calls: CallMeter

  /**
   * The hang up that's waiting, or null
   */
  private parting: Alarm | null

  /**
   * @param channel the connection underneath
   * @param now clock time in ms
   */
  private constructor(channel: Channel, now: number) {
    this.channel = channel
    this.token = null
    this.admitted = false
    this.stage = JoinStage.CONNECTED
    this.room = null
    this.reason = null
    this.touched = now
    this.operated = now
    this.calls = new CallMeter()
    this.parting = null
  }

  /**
   * The peer a connection already has, or a fresh one
   * @param channel the connection to look on
   * @param now clock time in ms
   */
  public static of(channel: Channel, now: number): GamePeer {
    const known = channel.attributes.get<GamePeer>(GamePeer.key)
    if (known !== null) return known

    const peer = new GamePeer(channel, now)
    channel.attributes.set<GamePeer>(GamePeer.key, peer)

    return peer
  }

  /**
   * Whether the client showed a good token
   */
  public get authenticated(): boolean {
    return this.token !== null
  }

  /**
   * User id from the token, or an empty text
   */
  public get userId(): string {
    return this.token?.userId ?? ''
  }

  /**
   * Values custom authentication left in the token, or null
   */
  public get authCookie(): AuthToken['authCookie'] {
    const cookie = this.token?.authCookie ?? null

    return cookie === null || Object.keys(cookie).length === 0 ? null : cookie
  }

  /**
   * Whether the client speaks JSON
   */
  public get json(): boolean {
    return PhotonPeer.of(this.channel)?.json ?? false
  }

  /**
   * Whether the transport keeps others from reading along
   */
  public get secure(): boolean {
    return PhotonPeer.of(this.channel)?.secure ?? false
  }

  /**
   * Sends a packet if the connection is still up
   * @param packet a typed packet or an envelope
   */
  public send(packet: unknown): void {
    if (!this.channel.isActive) return
    this.channel.writeAndFlushSync(packet)
  }

  /**
   * Writes a whole frame straight to the socket
   * @param frame bytes as the client reads them
   */
  public pass(frame: Uint8Array): void {
    if (!this.channel.isActive) return
    this.channel.writeAndFlushEncodedSync(frame)
  }

  /**
   * Hangs up after a while
   * @param clock runs the wait
   * @param delay how long to wait in ms
   */
  public part(clock: Clock, delay: number): void {
    if (this.parting !== null) return

    this.parting = clock.after(delay, (): void => {
      this.parting = null
      void this.channel.close()
    })
  }

  /**
   * Hangs up now
   */
  public drop(): void {
    this.settle()
    void this.channel.close()
  }

  /**
   * Calls off a waiting hang up
   */
  public settle(): void {
    this.parting?.cancel()
    this.parting = null
  }
}
