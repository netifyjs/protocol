import {
  Channel,
  type HandlerContext,
  OutboundHandlerAdapter,
} from '@netifyjs/netify'

import { SinkTransport } from '../../../scale/sink/index.ts'
import { BalancingCodec } from '../../balancing/codec/index.ts'
import { PacketAdapter } from '../../balancing/packet/adapter/index.ts'
import type { ServerRoleId } from '../../balancing/role/index.ts'
import { Envelope } from '../../envelope/index.ts'

/**
 * Keeps the envelope a codec made
 * @class
 */
class Catch extends OutboundHandlerAdapter {
  /**
   * The last envelope written, or null
   */
  public caught: Envelope | null

  /**
   * Starts empty
   */
  public constructor() {
    super()

    this.caught = null
  }

  /**
   * Keeps an envelope and drops everything else
   * @param _context unused
   * @param message what the codec wrote
   */
  public override write(
    _context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    this.writeSync(_context, message)

    return Promise.resolve()
  }

  /**
   * Keeps an envelope and drops everything else, without a promise
   * @param _context unused
   * @param message what the codec wrote
   */
  public writeSync(_context: HandlerContext, message: unknown): boolean {
    this.caught = message instanceof Envelope ? (message as Envelope) : null

    return true
  }
}

/**
 * Turns typed packets into envelopes outside any connection
 * @class
 */
export class PacketPress {
  /**
   * A connection to nowhere that holds the codec
   */
  private readonly channel: Channel

  /**
   * Keeps what the codec makes
   */
  private readonly output: Catch

  /**
   * @param role which server's packets it writes
   */
  public constructor(role: ServerRoleId) {
    this.channel = new Channel(new SinkTransport())
    this.output = new Catch()
    this.channel.pipeline
      .addLast<Catch>('catch', this.output)
      .addLast<BalancingCodec>('codec', BalancingCodec.of(role))
  }

  /**
   * The envelope a packet travels in, or null
   * @param packet a typed packet, or anything else
   */
  public envelope(packet: unknown): Envelope | null {
    if (!(packet instanceof PacketAdapter)) return null

    this.output.caught = null
    this.channel.pipeline.writeSync(packet)

    return this.output.caught
  }
}
