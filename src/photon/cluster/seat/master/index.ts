import type { Channel } from '@netifyjs/netify'

import type { MasterServer } from '../../../master/server/index.ts'
import { MessagePipeline } from '../../../message/pipeline/index.ts'
import { BackBridge } from '../../back/index.ts'
import type { Directory } from '../../directory/index.ts'
import { FrontBridge } from '../../front/index.ts'
import { SessionMover } from '../../mover/index.ts'
import { MasterRouter } from '../../route/master/index.ts'
import { Seeds, type SessionSeed } from '../../seed/index.ts'

/**
 * A Master's place among the shards
 * @class
 */
export class MasterSeat {
  /**
   * The Master of this shard
   */
  private readonly server: MasterServer

  /**
   * Carries sessions to other shards
   */
  private readonly mover: SessionMover

  /**
   * Addresses every shard listens on, or null
   */
  private readonly directory: Directory | null

  /**
   * @param server the Master of this shard
   * @param mover carries sessions to other shards
   * @param directory addresses every shard listens on, or null
   */
  public constructor(
    server: MasterServer,
    mover: SessionMover,
    directory: Directory | null,
  ) {
    this.server = server
    this.mover = mover
    this.directory = directory
  }

  /**
   * Adds the cluster's handlers to a client's pipeline
   * @param channel the client's connection
   */
  public outfit(channel: Channel): void {
    const pipeline = channel.pipeline
    if (pipeline.context(SessionMover.DISPATCHER) === null) return

    pipeline
      .addAfter<FrontBridge>(
        MessagePipeline.handler,
        FrontBridge.NAME,
        new FrontBridge(),
      )
      .addBefore<MasterRouter>(
        SessionMover.DISPATCHER,
        MasterRouter.NAME,
        this.router(),
      )
  }

  /**
   * Builds the pipeline of a session moved here
   * @param channel the session's connection on this shard
   * @param seed what the session knew
   */
  public adopt(channel: Channel, seed: SessionSeed): void {
    const init = Seeds.init(seed)
    const photon = Seeds.open(channel, seed)
    photon.initialise(init)
    void this.server.tokens.init(init, photon)

    const pipeline = channel.pipeline
    pipeline.addLast<BackBridge>(BackBridge.NAME, new BackBridge(init))
    void this.server.setup(false)(channel)

    if (pipeline.context(SessionMover.DISPATCHER) === null) return
    pipeline.addBefore<MasterRouter>(
      SessionMover.DISPATCHER,
      MasterRouter.NAME,
      this.router(),
    )
  }

  /**
   * A router for one connection
   */
  private router(): MasterRouter {
    return new MasterRouter(this.mover, this.server.tokens, this.directory)
  }
}
