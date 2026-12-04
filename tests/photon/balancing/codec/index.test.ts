import { afterAll, describe, expect, test } from 'bun:test'

import {
  Bootstrap,
  InboundHandlerAdapter,
  ServerBootstrap,
  type Channel,
  type HandlerContext,
  type ServerChannel,
} from '@netifyjs/netify'

import { PacketDispatcher, on, Session } from '../../../../src/index.ts'
import {
  BalancingCodec,
  CustomEvent,
  ErrorCode,
  ErrorMessage,
  JoinGameRequest,
  JoinGameResponse,
  type PacketAdapter,
  RaiseEventRequest,
  ReplyAdapter,
  ServerRole,
  Travel,
  UnknownResponse,
} from '../../../../src/photon/balancing/index.ts'
import {
  OperationRequest,
  PhotonValue,
} from '../../../../src/photon/binary/index.ts'
import { Envelope } from '../../../../src/photon/envelope/index.ts'
import { Delivery } from '../../../../src/photon/frame/index.ts'
import { MessagePipeline } from '../../../../src/photon/message/pipeline/index.ts'
import { Subprotocol } from '../../../../src/photon/websocket/subprotocol/index.ts'

/**
 * A room that relays events and never lets anyone join
 * @class
 */
class RoomHandler {
  /**
   * Everyone connected, by actor number
   */
  private readonly sessions: Map<number, Session<number>>

  /**
   * How each raised event came in
   */
  public readonly travels: Travel[]

  /**
   * Starts empty
   */
  public constructor() {
    this.sessions = new Map<number, Session<number>>()
    this.travels = []
  }

  /**
   * Gives a connection its actor number
   * @param channel the connection
   */
  public seat(channel: Channel): void {
    const session = Session.of<number>(channel)
    session.user = this.sessions.size + 1

    this.sessions.set(session.user, session)
  }

  /**
   * Passes an event to everyone else the way it came in
   * @param session the sender
   * @param packet what was raised
   */
  @on<RaiseEventRequest>(RaiseEventRequest)
  public raise(session: Session<number>, packet: RaiseEventRequest): void {
    this.travels.push(packet.travel)

    const event = CustomEvent.of(
      packet.eventCode,
      session.user ?? 0,
      packet.data,
    ).via(packet.travel)

    for (const other of this.sessions.values()) {
      if (other !== session) other.send(event)
    }
  }

  /**
   * Refuses every join
   * @param session the joiner
   * @param packet which room they asked for
   */
  @on<JoinGameRequest>(JoinGameRequest)
  public join(session: Session<number>, packet: JoinGameRequest): void {
    session.send(
      JoinGameResponse.failure(
        ErrorCode.GAME_DOES_NOT_EXIST,
        ErrorMessage.GAME_ID_DOES_NOT_EXIST,
      ).to(packet),
    )
  }
}

/**
 * Keeps the typed packets a client reads
 * @class
 */
class Inbox extends InboundHandlerAdapter {
  /**
   * Packets nobody has asked for yet
   */
  private readonly held: PacketAdapter[]

  /**
   * Callers waiting for a packet
   */
  private readonly waiting: ((packet: PacketAdapter) => void)[]

  /**
   * Starts empty
   */
  public constructor() {
    super()

    this.held = []
    this.waiting = []
  }

  /**
   * Hands a packet to whoever waits, or keeps it
   * @param _context the connection
   * @param message a typed packet or something from the message layer
   */
  public override channelRead(
    _context: HandlerContext,
    message: unknown,
  ): void {
    if (!(message instanceof ReplyAdapter || message instanceof CustomEvent)) {
      return
    }

    const waiter = this.waiting.shift()
    if (waiter === undefined) this.held.push(message)
    else waiter(message)
  }

  /**
   * The next packet read
   */
  public next(): Promise<PacketAdapter> {
    const held = this.held.shift()
    if (held !== undefined) return Promise.resolve<PacketAdapter>(held)

    return new Promise<PacketAdapter>(
      (resolve: (packet: PacketAdapter) => void): void => {
        this.waiting.push(resolve)
      },
    )
  }
}

const room = new RoomHandler()

const server: ServerChannel = await new ServerBootstrap()
  .childHandler(
    MessagePipeline.tcpServer((channel: Channel): void => {
      room.seat(channel)

      channel.pipeline
        .addLast<BalancingCodec>('codec', BalancingCodec.of(ServerRole.GAME))
        .addLast<PacketDispatcher<number>>(
          'dispatcher',
          PacketDispatcher.of<number>().add<RoomHandler>(room),
        )
    }),
  )
  .bind({
    /**
     * Loopback only
     */
    hostname: '127.0.0.1',
    /**
     * Any free port
     */
    port: 0,
  })

afterAll(async (): Promise<void> => {
  await server.close()
})

/**
 * A client of the room that reads typed packets
 * @param inbox collects what the client reads
 */
const dial = (inbox: Inbox): Promise<Channel> =>
  new Bootstrap()
    .handler(
      MessagePipeline.tcpClient(
        {
          /**
           * Protocol 1.8 on the wire
           */
          protocol: Subprotocol.GP_BINARY_V18,
          /**
           * Any id does
           */
          application: 'Game',
        },
        (channel: Channel): void => {
          channel.pipeline
            .addLast<BalancingCodec>(
              'codec',
              BalancingCodec.of(ServerRole.GAME),
            )
            .addLast<Inbox>('inbox', inbox)
        },
      ),
    )
    .connect({
      /**
       * Where the room listens
       */
      hostname: '127.0.0.1',
      /**
       * Port the room got
       */
      port: server.port,
    })

describe('LoadBalancing codec', (): void => {
  test('carries typed packets between peers and answers requests it cannot read', async (): Promise<void> => {
    const first = new Inbox()
    const second = new Inbox()
    const sender = await dial(first)
    const receiver = await dial(second)
    const nameless = Envelope.reliable<OperationRequest>(
      OperationRequest.of(226),
    )
    const unheard = Envelope.reliable<OperationRequest>(OperationRequest.of(99))

    await receiver.writeAndFlush(JoinGameRequest.rejoin('lost'))
    await second.next()

    await sender.writeAndFlush(
      RaiseEventRequest.of(7, PhotonValue.string('hello')).via(
        Travel.unreliable(3),
      ),
    )
    const relayed = await second.next()

    await sender.writeAndFlush(JoinGameRequest.rejoin('lost'))
    const refused = await first.next()
    await sender.writeAndFlush(nameless)
    const invalid = await first.next()
    await sender.writeAndFlush(unheard)
    const unknown = await first.next()

    expect<PacketAdapter>(relayed).toEqual(
      CustomEvent.of(7, 1, PhotonValue.string('hello')).via(
        Travel.unreliable(3),
      ),
    )
    expect<Travel[]>(room.travels).toEqual([
      Travel.of(Delivery.UNRELIABLE, 3, false),
    ])
    expect<PacketAdapter>(refused).toEqual(
      JoinGameResponse.failure(
        ErrorCode.GAME_DOES_NOT_EXIST,
        ErrorMessage.GAME_ID_DOES_NOT_EXIST,
      ),
    )
    expect<PacketAdapter>(invalid).toEqual(
      JoinGameResponse.failure(
        ErrorCode.OPERATION_INVALID,
        'Missing value 255',
      ),
    )
    expect<PacketAdapter>(unknown).toEqual(
      UnknownResponse.failure(
        99,
        ErrorCode.OPERATION_INVALID,
        ErrorMessage.UNKNOWN_OPERATION_CODE,
      ),
    )

    await Promise.all([sender.close(), receiver.close()])
  })
})
