import { type HandlerContext, InboundHandlerAdapter } from '@netifyjs/netify'

import { CreateGameRequest } from '../../../balancing/packet/game/create/request/index.ts'
import { JoinGameRequest } from '../../../balancing/packet/game/join/request/index.ts'
import type { TokenAuthority } from '../../../crypto/token/authority/index.ts'
import type { Clock } from '../../../game/clock/index.ts'
import { GamePeer } from '../../../game/peer/index.ts'
import { Luggage, type SessionMover } from '../../mover/index.ts'
import { MasterRouter } from '../master/index.ts'

/**
 * Moves a Game Server's clients to the shard of the room they enter
 * @class
 */
export class GameRouter extends InboundHandlerAdapter {
  /**
   * Pipeline name of the router
   */
  public static readonly NAME: string = 'photon:cluster:game'

  /**
   * Carries sessions to other shards
   */
  private readonly mover: SessionMover

  /**
   * Seals the token a session takes along
   */
  private readonly authority: TokenAuthority

  /**
   * Tells the time
   */
  private readonly clock: Clock

  /**
   * @param mover carries sessions to other shards
   * @param authority seals the token a session takes along
   * @param clock tells the time
   */
  public constructor(
    mover: SessionMover,
    authority: TokenAuthority,
    clock: Clock,
  ) {
    super()

    this.mover = mover
    this.authority = authority
    this.clock = clock
  }

  /**
   * Moves a client that enters a room living elsewhere
   * @param context the connection
   * @param message a packet, or anything else
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (
      message instanceof CreateGameRequest ||
      message instanceof JoinGameRequest
    ) {
      return this.enter(context, message)
    }

    return context.fireChannelRead(message)
  }

  /**
   * Moves the client if the room it asks for lives elsewhere
   * @param context the connection
   * @param message the create or join request
   */
  private async enter(
    context: HandlerContext,
    message: CreateGameRequest | JoinGameRequest,
  ): Promise<void> {
    const room = message.roomName
    const token = GamePeer.of(context.channel, this.clock.now()).token
    const moved =
      room !== null &&
      token !== null &&
      (await this.mover.move(
        context,
        `${MasterRouter.SCOPE}${room}`,
        Luggage.game(this.authority.seal(token, false)),
      ))
    if (moved) return

    await context.fireChannelRead(message)
  }
}
