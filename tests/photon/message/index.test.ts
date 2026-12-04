import { afterAll, describe, expect, test } from 'bun:test'

import {
  Bootstrap,
  type Channel,
  type ChannelSetup,
  DatagramBootstrap,
  type DatagramChannel,
  type DatagramPacket,
  type HandlerContext,
  InboundHandlerAdapter,
  ServerBootstrap,
  type ServerChannel,
} from '@netifyjs/netify'

import {
  EventData,
  OperationRequest,
  OperationResponse,
  ParameterTable,
  PhotonHashtable,
  PhotonValue,
  Shape,
} from '../../../src/photon/binary/index.ts'
import {
  ConnectionEncryption,
  EncryptionData,
  PayloadCipher,
  Refusal,
} from '../../../src/photon/crypto/index.ts'
import {
  EnetClient,
  EnetGateway,
  type EnetOptions,
  EnetPeer,
} from '../../../src/photon/enet/index.ts'
import { Envelope } from '../../../src/photon/envelope/index.ts'
import { Frame } from '../../../src/photon/frame/index.ts'
import {
  InitForm,
  type InitFields,
  InitRequest,
  InternalOperations,
  MessagePipeline,
  MessageType,
  OnceAnswer,
  PhotonPeer,
  WireMessage,
} from '../../../src/photon/message/index.ts'
import { ServerClock, TcpClientCodec } from '../../../src/photon/tcp/index.ts'
import { Subprotocol } from '../../../src/photon/websocket/index.ts'

/**
 * A clock stuck at one moment
 * @class
 */
class StoppedClock extends ServerClock {
  /**
   * Always the same time
   */
  public override now(): number {
    return 0x01020304
  }
}

/**
 * Keeps what a connection reads and hands it out in order
 * @class
 */
class Inbox extends InboundHandlerAdapter {
  /**
   * Messages nobody has asked for yet
   */
  private readonly held: unknown[]

  /**
   * Callers waiting for a message
   */
  private readonly waiting: ((message: unknown) => void)[]

  /**
   * Starts empty
   */
  public constructor() {
    super()

    this.held = []
    this.waiting = []
  }

  /**
   * Hands a message to whoever waits, or keeps it
   * @param _context the connection
   * @param message whatever the layer below read
   */
  public override channelRead(
    _context: HandlerContext,
    message: unknown,
  ): void {
    this.push(message)
  }

  /**
   * Adds a message from outside a pipeline
   * @param message whatever arrived
   */
  public push(message: unknown): void {
    const waiter = this.waiting.shift()
    if (waiter === undefined) this.held.push(message)
    else waiter(message)
  }

  /**
   * The next message read
   */
  public next(): Promise<unknown> {
    if (this.held.length > 0) return Promise.resolve(this.held.shift())

    return new Promise<unknown>((resolve: (message: unknown) => void): void => {
      this.waiting.push(resolve)
    })
  }
}

/**
 * A server application that answers every request and relays one of them
 * @class
 */
class Room extends InboundHandlerAdapter {
  /**
   * Operation that's relayed to everyone as an event
   */
  public static readonly RELAY: number = 253

  /**
   * Event the relayed parameters travel in
   */
  public static readonly RELAYED: number = 200

  /**
   * Inits the message layer reported
   */
  public readonly inits: InitRequest[]

  /**
   * Requests that reached the application
   */
  public readonly requests: Envelope[]

  /**
   * Connections that take relayed events
   */
  private readonly members: Set<Channel>

  /**
   * Starts empty
   */
  public constructor() {
    super()

    this.inits = []
    this.requests = []
    this.members = new Set<Channel>()
  }

  /**
   * Notes an init and answers its token
   * @param context the connection
   * @param event an init, or anything else
   */
  public override async userEventTriggered(
    context: HandlerContext,
    event: unknown,
  ): Promise<void> {
    if (!(event instanceof InitRequest)) return

    this.inits.push(event)
    this.members.add(context.channel)
    if (event.token !== null) {
      await context.writeAndFlush(OnceAnswer.master('renewed'))
    }
  }

  /**
   * Forgets a connection
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): void {
    this.members.delete(context.channel)
  }

  /**
   * Answers a request with its own parameters
   * @param context the connection
   * @param message an envelope with a request
   */
  public override async channelRead(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    if (!(message instanceof Envelope)) return

    const envelope = message as Envelope
    const request = envelope.message
    if (!(request instanceof OperationRequest)) return

    this.requests.push(envelope)
    if (request.code === Room.RELAY) {
      for (const member of this.members) {
        await member.writeAndFlush(
          Envelope.reliable<EventData>(
            EventData.of(Room.RELAYED, request.parameters),
          ),
        )
      }
    }

    await context.writeAndFlush(
      Envelope.of<OperationResponse>(
        OperationResponse.success(request.code, request.parameters),
        envelope.delivery,
        envelope.channel,
        envelope.encrypted,
      ),
    )
  }
}

/**
 * Notes the flags byte of every datagram a socket receives
 * @class
 */
class Tap extends InboundHandlerAdapter<DatagramPacket> {
  /**
   * Flags bytes in arrival order
   */
  public readonly flags: number[]

  /**
   * Starts empty
   */
  public constructor() {
    super()

    this.flags = []
  }

  /**
   * Notes a datagram and passes it on
   * @param context the socket
   * @param packet what arrived
   */
  public override channelRead(
    context: HandlerContext,
    packet: DatagramPacket,
  ): void | Promise<void> {
    this.flags.push(packet.content.getUint8(2))
    return context.fireChannelRead(packet)
  }
}

/**
 * Switches a client to encrypted datagrams once its init is out
 * @class
 */
class Lock extends InboundHandlerAdapter {
  /**
   * Mode and secrets the Name Server would have sent
   */
  private readonly data: EncryptionData

  /**
   * @param data mode and secrets the Name Server would have sent
   */
  public constructor(data: EncryptionData) {
    super()

    this.data = data
  }

  /**
   * Turns encryption on
   * @param context the connection
   */
  public override channelActive(context: HandlerContext): void | Promise<void> {
    const peer = PhotonPeer.of(context.channel)
    peer?.encrypt(peer.encryption(this.data))

    return context.fireChannelActive()
  }
}

/**
 * Loopback, any free port
 */
const local = { hostname: '127.0.0.1', port: 0 }

/**
 * Timing that keeps the UDP tests quick
 */
const quick: EnetOptions = {
  /**
   * Acks leave on the next turn
   */
  ackDelay: 0,
  /**
   * Messages leave on the next turn
   */
  sendDelay: 0,
  /**
   * Resends come early
   */
  resendTimeout: 20,
}

/**
 * Secrets by the token text that stands for them
 */
const issued = new Map<string, EncryptionData>([
  ['payload', EncryptionData.payload()],
  ['datagram', EncryptionData.randomised()],
])

const room = new Room()
const tap = new Tap()

/**
 * Adds the application to a connection
 * @param channel the connection
 */
const application: ChannelSetup = (channel: Channel): void => {
  channel.pipeline.addLast<Room>('room', room)
}

/**
 * How every server under test is set up
 */
const options = {
  /**
   * Never moves
   */
  clock: new StoppedClock(),
  /**
   * Finds the secrets a token stands for
   * @param init how the client introduced itself
   * @param peer the connection
   */
  gate: (init: InitRequest, peer: PhotonPeer): ConnectionEncryption => {
    const data = issued.get(init.token?.text() ?? '')

    return data === undefined
      ? ConnectionEncryption.refused(Refusal.expiredInit())
      : peer.encryption(data)
  },
}

const tcp: ServerChannel = await new ServerBootstrap()
  .childHandler(MessagePipeline.tcpServer(application, options))
  .bind(local)
const web: ServerChannel = await new ServerBootstrap()
  .childHandler(MessagePipeline.webSocketServer(application, options))
  .bind(local)
const gateway = EnetGateway.of({
  ...quick,
  /**
   * The message layer and the application
   */
  setup: MessagePipeline.udpServer(application, options),
})
const udp = await new DatagramBootstrap()
  .handler((channel: DatagramChannel): void => {
    channel.pipeline
      .addLast<Tap>('tap', tap)
      .addLast<EnetGateway>('enet', gateway)
  })
  .bind(local)

afterAll(async (): Promise<void> => {
  gateway.shutdown()
  await Promise.all([tcp.close(), web.close(), udp.close()])
})

/**
 * Adds an inbox to a client connection
 * @param inbox collects what the client reads
 */
const collecting =
  (inbox: Inbox): ChannelSetup =>
  (channel: Channel): void => {
    channel.pipeline.addLast<Inbox>('inbox', inbox)
  }

/**
 * A TCP client of the server under test
 * @param init how the client introduces itself
 * @param inbox collects what the client reads
 */
const dial = (init: InitFields, inbox: Inbox): Promise<Channel> =>
  new Bootstrap()
    .handler(MessagePipeline.tcpClient(init, collecting(inbox)))
    .connect({ hostname: '127.0.0.1', port: tcp.port })

/**
 * A WebSocket client of the server under test
 * @param init how the client introduces itself
 * @param inbox collects what the client reads
 */
const browse = (init: InitFields, inbox: Inbox): Promise<Channel> =>
  new Bootstrap()
    .handler(
      MessagePipeline.webSocketClient(
        `ws://127.0.0.1:${String(web.port)}`,
        init,
        collecting(inbox),
      ),
    )
    .connect({ hostname: '127.0.0.1', port: web.port })

/**
 * A request with one text parameter
 * @param code which operation it is
 * @param encrypted whether its body is encrypted on the wire
 */
const ask = (code: number, encrypted = false): Envelope<OperationRequest> =>
  Envelope.of<OperationRequest>(
    OperationRequest.of(
      code,
      ParameterTable.of().set(1, PhotonValue.string('é')),
    ),
    1,
    0,
    encrypted,
  )

/**
 * What matters about a response or event that arrived
 * @param message whatever the client read
 */
const seen = (message: unknown): unknown[] => {
  if (!(message instanceof Envelope)) return ['not an envelope', message]

  const envelope = message as Envelope
  const body = envelope.message
  const code = body instanceof OperationResponse ? body.returnCode : null

  return [body.code, code, envelope.encrypted, body.parameters.get(1)?.text()]
}

/**
 * The type of a message the layer passed up for itself
 * @param message whatever the client read
 */
const typeOf = (message: unknown): number | null =>
  message instanceof WireMessage ? message.type : null

/**
 * Kinds of the parameters of a relayed event, by code
 * @param message whatever the client read
 */
const kinds = (message: unknown): [number, number][] => {
  const body =
    message instanceof Envelope ? (message as Envelope).message : null
  if (!(body instanceof EventData)) return []

  return [...body.parameters.entries()].map<[number, number]>(
    ([code, value]: [number, PhotonValue]): [number, number] => [
      code,
      value.kind,
    ],
  )
}

describe('Photon message layer', (): void => {
  test('takes a classic init over TCP, swaps keys and encrypts on request', async (): Promise<void> => {
    for (const protocol of [
      Subprotocol.GP_BINARY_V16,
      Subprotocol.GP_BINARY_V18,
    ]) {
      const inbox = new Inbox()
      const channel = await dial({ protocol, application: 'NameServer' }, inbox)
      const peer = PhotonPeer.of(channel)
      const welcome = await inbox.next()
      const before = room.requests.length

      await channel.writeAndFlush(
        Frame.reliable(Uint8Array.of(0xf3, 0x82, 1, 2, 3)),
      )
      await channel.writeAndFlush(ask(230))
      const clear = await inbox.next()

      await channel.writeAndFlush(peer?.negotiate())
      const exchanged = await inbox.next()
      await channel.writeAndFlush(ask(220, true))
      const secret = await inbox.next()

      const init = room.inits.at(-1)
      expect<unknown[]>([
        typeOf(welcome),
        seen(clear),
        typeOf(exchanged),
        seen(secret),
        room.requests
          .slice(before)
          .map<boolean>((envelope: Envelope): boolean => envelope.encrypted),
        [init?.form, init?.protocol, init?.application],
        [init?.clientVersion, init?.sdk, init?.ipv6, init?.token],
      ]).toEqual([
        MessageType.INIT_RESPONSE,
        [230, 0, false, 'é'],
        MessageType.INTERNAL_RESPONSE,
        [220, 0, true, 'é'],
        [false, true],
        [InitForm.CLASSIC, protocol, 'NameServer'],
        ['4.1.8.17', 30, false, null],
      ])

      await channel.close()
    }
  })

  test('hangs up on a first message that is not an init', async (): Promise<void> => {
    const inbox = new Inbox()
    const before = room.inits.length
    const channel = await new Bootstrap()
      .handler((client: Channel): void => {
        client.pipeline
          .addLast<TcpClientCodec>('tcp', new TcpClientCodec())
          .addLast<Inbox>('inbox', inbox)
      })
      .connect({ hostname: '127.0.0.1', port: tcp.port })

    await channel.writeAndFlush(
      Frame.reliable(Uint8Array.of(0xf3, 0x02, 230, 0, 0)),
    )
    await channel.closed

    expect<number>(room.inits.length).toBe(before)
  })

  test('welcomes a WebSocket client unasked and answers a ping that comes first', async (): Promise<void> => {
    const inbox = new Inbox()
    const channel = await browse(
      { protocol: Subprotocol.GP_BINARY_V18, application: 'app' },
      inbox,
    )

    const welcome = await inbox.next()
    await channel.writeAndFlush(
      WireMessage.internalRequest(InternalOperations.ping(1234)),
    )
    const pong = await inbox.next()
    const answer = pong instanceof WireMessage ? pong.response() : null

    await channel.writeAndFlush(ask(230))
    const init = room.inits.at(-1)
    expect<unknown[]>([
      typeOf(welcome),
      typeOf(pong),
      [answer?.code, answer?.returnCode, answer?.debugMessage],
      [answer?.parameters.get(1), answer?.parameters.get(2)],
      seen(await inbox.next()),
      [init?.form, init?.protocol, init?.application, init?.sdk],
    ]).toEqual([
      MessageType.INIT_RESPONSE,
      MessageType.INTERNAL_RESPONSE,
      [1, 0, null],
      [PhotonValue.int(1234), PhotonValue.int(0x01020304)],
      [230, 0, false, 'é'],
      [InitForm.UPGRADE, Subprotocol.GP_BINARY_V18, 'app', 30],
    ])

    await channel.close()
  })

  test('reads the token of a WebSocket init and encrypts with its secret', async (): Promise<void> => {
    const inbox = new Inbox()
    const channel = await browse(
      {
        protocol: Subprotocol.GP_BINARY_V16,
        application: 'app',
        token: PhotonValue.string('payload'),
      },
      inbox,
    )
    const welcome = await inbox.next()
    const once = await inbox.next()
    const renewed =
      once instanceof Envelope ? (once as Envelope).message.parameters : null

    PhotonPeer.of(channel)?.encipher(
      PayloadCipher.issued(
        issued.get('payload')?.encryptionSecret ?? new Uint8Array(0),
      ),
    )
    await channel.writeAndFlush(ask(226, true))
    const init = room.inits.at(-1)
    expect<unknown[]>([
      typeOf(welcome),
      seen(once).slice(0, 3),
      [renewed?.get(223), renewed?.get(221)],
      seen(await inbox.next()),
      [init?.form, init?.application, init?.token],
    ]).toEqual([
      MessageType.INIT_RESPONSE,
      [231, 0, false],
      [PhotonValue.int(0), PhotonValue.string('renewed')],
      [226, 0, true, 'é'],
      [InitForm.HTTP, 'app', PhotonValue.string('payload')],
    ])
    await channel.close()

    const refused = new Inbox()
    const stale = await browse(
      {
        protocol: Subprotocol.GP_BINARY_V18,
        application: 'app',
        token: PhotonValue.string('stale'),
      },
      refused,
    )
    const [first, second] = [await refused.next(), await refused.next()]
    await stale.closed

    const failure =
      second instanceof Envelope ? (second as Envelope).message : null
    expect<unknown[]>([
      typeOf(first),
      seen(second).slice(0, 2),
      failure instanceof OperationResponse ? failure.debugMessage : null,
    ]).toEqual([
      MessageType.INIT_RESPONSE,
      [231, 32767],
      'Authentication token expired',
    ])
  })

  test('trades typed values between a JSON client and a binary one', async (): Promise<void> => {
    const binary = new Inbox()
    const channel = await dial(
      { protocol: Subprotocol.GP_BINARY_V18, application: 'app' },
      binary,
    )
    await binary.next()

    const texts = new Inbox()
    const socket = new WebSocket(
      `ws://127.0.0.1:${String(web.port)}/app?libversion=4.4.0.0`,
      'Json',
    )
    socket.addEventListener('message', (event: MessageEvent): void => {
      texts.push(String(event.data).replace(/^~m~\d+~m~/, ''))
    })
    const session = await texts.next()

    /**
     * Sends one framed JSON message
     * @param json the message
     */
    const send = (json: string): void => {
      socket.send(`~m~${String(json.length + 3)}~m~~j~${json}`)
    }

    const vals =
      '[245,{"255":4,"n":"é"},1,[1,2],2,[1,2.5],3,[1,"a",null],' +
      '4,4294967296,5,1.5,6,true,7,null,8,[]]'
    send('{"irq":1,"vals":[1,77]}')
    send(`{"req":253,"vals":${vals}}`)
    const [pong, event, response] = [
      await texts.next(),
      await texts.next(),
      await texts.next(),
    ]
    const relayed = await binary.next()
    const properties =
      relayed instanceof Envelope
        ? (relayed as Envelope).message.parameters.get(245)?.table()
        : null

    expect<unknown[]>([
      String(session).length,
      pong,
      event,
      response,
      kinds(relayed),
      properties?.get(PhotonValue.string('255')),
      room.inits.at(-1)?.protocol,
    ]).toEqual([
      36,
      '~j~{"irs":1,"vals":[1,77,2,16909060]}',
      `~j~{"evt":200,"vals":${vals}}`,
      `~j~{"res":253,"err":0,"vals":${vals}}`,
      [
        [245, Shape.hashtable().kind],
        [1, Shape.array(Shape.int()).kind],
        [2, Shape.array(Shape.double()).kind],
        [3, Shape.array(Shape.any()).kind],
        [4, Shape.long().kind],
        [5, Shape.double().kind],
        [6, Shape.bool().kind],
        [7, Shape.nothing().kind],
        [8, Shape.array(Shape.any()).kind],
      ],
      PhotonValue.int(4),
      Subprotocol.JSON,
    ])

    await channel.writeAndFlush(
      Envelope.reliable<OperationRequest>(
        OperationRequest.of(
          Room.RELAY,
          ParameterTable.of()
            .set(
              245,
              PhotonValue.hashtable(
                PhotonHashtable.of()
                  .set(PhotonValue.byte(255), PhotonValue.byte(4))
                  .set(PhotonValue.string('n'), PhotonValue.long(5)),
              ),
            )
            .set(1, PhotonValue.bytes(Uint8Array.of(1, 2, 3)))
            .set(2, PhotonValue.array(Shape.short(), [7, 8])),
        ),
      ),
    )
    expect<unknown>(await texts.next()).toBe(
      '~j~{"evt":200,"vals":[245,{"255":4,"n":5},1,[1,2,3],2,[7,8]]}',
    )

    socket.close()
    await channel.close()

    const inbox = new Inbox()
    const script = await browse(
      {
        protocol: Subprotocol.JSON,
        application: 'app',
        clientVersion: '4.4.0.0',
      },
      inbox,
    )
    const welcome = await inbox.next()

    await script.writeAndFlush(
      WireMessage.internalRequest(InternalOperations.ping(5)),
    )
    const pinged = await inbox.next()
    await script.writeAndFlush(ask(230))
    expect<unknown[]>([
      typeOf(welcome),
      pinged instanceof WireMessage
        ? pinged.response()?.parameters.get(2)
        : null,
      seen(await inbox.next()),
    ]).toEqual([
      MessageType.INIT_RESPONSE,
      PhotonValue.int(0x01020304),
      [230, 0, false, 'é'],
    ])
    await script.close()
  })

  test('carries inits, key exchanges and sealed datagrams over UDP', async (): Promise<void> => {
    const inbox = new Inbox()
    const client = await EnetClient.connect({
      ...quick,
      hostname: '127.0.0.1',
      port: udp.localAddress.port,
      /**
       * The message layer and an inbox
       */
      setup: MessagePipeline.udpClient(
        { protocol: Subprotocol.GP_BINARY_V18, application: 'udp' },
        collecting(inbox),
      ),
    })
    const welcome = await inbox.next()

    await client.channel.writeAndFlush(
      PhotonPeer.of(client.channel)?.negotiate(),
    )
    const exchanged = await inbox.next()
    await client.channel.writeAndFlush(ask(230, true))
    expect<unknown[]>([
      typeOf(welcome),
      typeOf(exchanged),
      seen(await inbox.next()),
      room.inits.at(-1)?.application,
      tap.flags.includes(1),
    ]).toEqual([
      MessageType.INIT_RESPONSE,
      MessageType.INTERNAL_RESPONSE,
      [230, 0, true, 'é'],
      'udp',
      false,
    ])
    await client.disconnect()

    const sealed = new Inbox()
    const data = issued.get('datagram') ?? EncryptionData.randomised()
    const locked = await EnetClient.connect({
      ...quick,
      hostname: '127.0.0.1',
      port: udp.localAddress.port,
      /**
       * The message layer, the switch to encryption and an inbox
       */
      setup: MessagePipeline.udpClient(
        {
          protocol: Subprotocol.GP_BINARY_V16,
          application: 'udp',
          token: PhotonValue.string('datagram'),
        },
        (channel: Channel): void => {
          channel.pipeline
            .addLast<Lock>('lock', new Lock(data))
            .addLast<Inbox>('inbox', sealed)
        },
      ),
    })
    const [first, once] = [await sealed.next(), await sealed.next()]
    const mark = tap.flags.length

    await locked.channel.writeAndFlush(ask(226))
    const answer = await sealed.next()
    expect<unknown[]>([
      typeOf(first),
      seen(once).slice(0, 2),
      seen(answer),
      EnetPeer.of(locked.channel)?.encrypted,
      PhotonPeer.of(locked.channel)?.secure,
      tap.flags.length > mark,
      tap.flags.slice(mark).every((flags: number): boolean => flags === 1),
    ]).toEqual([
      MessageType.INIT_RESPONSE,
      [231, 0],
      [226, 0, false, 'é'],
      true,
      true,
      true,
      true,
    ])
    await locked.disconnect()
  })
})
