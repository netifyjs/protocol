import type { Channel } from '@netifyjs/netify'

import type { TokenAuthority } from '../../../crypto/token/authority/index.ts'
import type { Clock } from '../../../game/clock/index.ts'
import { GamePeer } from '../../../game/peer/index.ts'
import { GameServer } from '../../../game/server/index.ts'
import { MessagePipeline } from '../../../message/pipeline/index.ts'
import { BackBridge } from '../../back/index.ts'
import { FrontBridge } from '../../front/index.ts'
import type { SessionMover } from '../../mover/index.ts'
import { GameRouter } from '../../route/game/index.ts'
import { Seeds, type SessionSeed } from '../../seed/index.ts'
import { SpreadHandler, type Spreader } from '../../spread/index.ts'

/**
 * A Game Server's place among the shards
 * @class
 */
export class GameSeat {
  /**
   * The Game Server of this shard
   */
  private readonly server: GameServer

  /**
   * Carries sessions to other shards, or null
   */
  private readonly mover: SessionMover | null

  /**
   * Gathers room broadcasts
   */
  private readonly spreader: Spreader

  /**
   * Seals and reads the tokens sessions take along
   */
  private readonly authority: TokenAuthority

  /**
   * Tells the time
   */
  private readonly clock: Clock

  /**
   * @param server the Game Server of this shard
   * @param mover carries sessions to other shards, or null
   * @param spreader gathers room broadcasts
   * @param authority seals and reads the tokens sessions take along
   * @param clock tells the time
   */
  public constructor(
    server: GameServer,
    mover: SessionMover | null,
    spreader: Spreader,
    authority: TokenAuthority,
    clock: Clock,
  ) {
    this.server = server
    this.mover = mover
    this.spreader = spreader
    this.authority = authority
    this.clock = clock
  }

  /**
   * Adds the cluster's handlers to a client's pipeline
   * @param channel the client's connection
   */
  public outfit(channel: Channel): void {
    const pipeline = channel.pipeline
    pipeline
      .addAfter<FrontBridge>(
        MessagePipeline.handler,
        FrontBridge.NAME,
        new FrontBridge(),
      )
      .addBefore<SpreadHandler>(
        GameServer.dispatcher,
        SpreadHandler.NAME,
        new SpreadHandler(this.spreader),
      )
    if (this.mover === null) return

    pipeline.addBefore<GameRouter>(
      GameServer.dispatcher,
      GameRouter.NAME,
      new GameRouter(this.mover, this.authority, this.clock),
    )
  }

  /**
   * Builds the pipeline of a session moved here
   * @param channel the session's connection on this shard
   * @param seed what the session knew
   */
  public adopt(channel: Channel, seed: SessionSeed): void {
    const token = this.authority.verify(seed.ticket).token
    if (token === null) throw new Error('Ticket is invalid')

    const init = Seeds.init(seed)
    Seeds.open(channel, seed).initialise(init)
    channel.pipeline.addLast<BackBridge>(BackBridge.NAME, new BackBridge(init))

    void this.server.setup(false)(channel)
    channel.pipeline.addBefore<SpreadHandler>(
      GameServer.dispatcher,
      SpreadHandler.NAME,
      new SpreadHandler(this.spreader),
    )
    GamePeer.of(channel, this.clock.now()).token = token
  }
}
