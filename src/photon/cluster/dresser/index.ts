import {
  type Channel,
  type ChannelHandler,
  type ChannelSetup,
  type HandlerContext,
  InboundHandlerAdapter,
} from '@netifyjs/netify'

import { MessagePipeline } from '../../message/pipeline/index.ts'
import type { Mountable } from '../../server/listeners/index.ts'

/**
 * Adds handlers to a pipeline a server has finished building
 * @param channel the connection
 */
export type Outfit = (channel: Channel) => void

/**
 * Adds the cluster's handlers to a pipeline a server built
 * @class
 */
export class Dresser extends InboundHandlerAdapter {
  /**
   * Pipeline name of the dresser
   */
  public static readonly NAME: string = 'photon:cluster:dresser'

  /**
   * Adds the cluster's handlers
   */
  private readonly outfit: Outfit

  /**
   * @param outfit adds the cluster's handlers
   */
  public constructor(outfit: Outfit) {
    super()

    this.outfit = outfit
  }

  /**
   * A server whose connections also get the cluster's handlers
   * @param server builds the pipelines
   * @param outfit adds the cluster's handlers
   */
  public static mount(server: Mountable, outfit: Outfit): Mountable {
    return {
      tcp: (): ChannelSetup => Dresser.after(server.tcp(), outfit),
      udp: (): ChannelSetup => Dresser.after(server.udp(), outfit),
      webSocket: (secure = false): ChannelSetup =>
        Dresser.after(server.webSocket(secure), outfit),
    }
  }

  /**
   * A setup that leaves a dresser behind
   * @param setup builds the server's pipeline
   * @param outfit adds the cluster's handlers
   */
  private static after(setup: ChannelSetup, outfit: Outfit): ChannelSetup {
    return async (channel: Channel): Promise<void> => {
      await setup(channel)
      channel.pipeline.addLast<Dresser>(Dresser.NAME, new Dresser(outfit))
    }
  }

  /**
   * Dresses the pipeline once the message layer is in it
   * @param context the connection
   */
  public override async channelActive(context: HandlerContext): Promise<void> {
    const pipeline = context.pipeline
    if (pipeline.get<ChannelHandler>(MessagePipeline.handler) === null) {
      await context.fireChannelActive()
      return
    }

    this.outfit(context.channel)
    await context.fireChannelActive()
    pipeline.remove<Dresser>(context.name)
  }
}
