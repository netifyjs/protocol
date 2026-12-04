import { afterAll, describe, expect, test } from 'bun:test'

import {
  DatagramBootstrap,
  HttpObjectAggregator,
  HttpServerCodec,
  ServerBootstrap,
  type Channel,
  type DatagramChannel,
  type ServerChannel,
} from '@netifyjs/netify'

import { PacketDispatcher, type Session } from '../../../../src/index.ts'
import {
  BanUserRequest,
  BlueBox,
  ClientDisconnectionEvent,
  CreateSFSGameRequest,
  DisconnectionReason,
  ExtensionRequest,
  ExtensionResponse,
  GenericMessageRequest,
  GenericMessageResponse,
  HandshakeRequest,
  HandshakeResponse,
  InvitationEvent,
  InvitationReplyRequest,
  JoinRoomRequest,
  JoinRoomResponse,
  KickUserRequest,
  type LoginAttempt,
  LoginRequest,
  LoginResponse,
  LoginVerdict,
  ManualDisconnectionRequest,
  type Member,
  PingPongRequest,
  PingPongResponse,
  PacketCipher,
  Privilege,
  QuickJoinGameRequest,
  QuickJoinGameResponse,
  ReconnectionFailureEvent,
  RoomSettingsFormat,
  SetUserPositionRequest,
  SetUserPositionResponse,
  SfsObject,
  SmartFox2X,
  SmartFox2XCodec,
  UdpGateway,
  UserEnterRoomEvent,
  UserLostEvent,
  Vec3D,
  WebHandler,
  Zones,
  extension,
} from '../../../../src/smartfox/x2/index.ts'
import { Poller } from '../../../fixtures/poller/index.ts'
import { Postbox } from '../../../fixtures/postbox/index.ts'
import { Visitor } from '../../../fixtures/visitor/index.ts'

const protocol = SmartFox2X.server()
const zones = Zones.of(protocol, {
  /**
   * The one zone under test
   */
  game: {
    /**
     * A chat room and an open world
     */
    rooms: [
      {
        /**
         * Shown in the room list
         */
        name: 'Lobby',
      },
      {
        /**
         * Shown in the room list
         */
        name: 'World',
        /**
         * Players see ten units around them
         */
        mmo: {
          /**
           * How far a player sees
           */
          defaultAOI: Vec3D.ints(10, 10),
          /**
           * Proximity lists go out at once
           */
          proximityListUpdateMillis: 0,
        },
      },
    ],
    /**
     * Lost players have five seconds to come back
     */
    reconnectionSeconds: 5,
    /**
     * Head counts go out at once
     */
    userCountInterval: 0,
    /**
     * The player called admin runs the place
     * @param attempt what the client sent
     */
    authenticator: (attempt: LoginAttempt): LoginVerdict =>
      LoginVerdict.accept(
        null,
        attempt.name === 'admin' ? Privilege.ADMINISTRATOR : null,
      ),
  },
})
const udp = new UdpGateway(protocol, zones)

/**
 * The game's own code
 * @class
 */
class EchoExtension {
  /**
   * Sends a request's parameters back the way they came
   * @param session the connection
   * @param packet what the client sent
   */
  @extension('echo')
  public echo(session: Session<Member>, packet: ExtensionRequest): void {
    const response = ExtensionResponse.of('echo', packet.params)
    if (packet.packetId === null) session.send(response)
    else udp.send(session.channel, response)
  }
}

const dispatcher = zones
  .serve(PacketDispatcher.of<Member>())
  .add<EchoExtension>(new EchoExtension())

/**
 * The pipeline every player gets, on a socket or tunnelled
 * @param channel a new connection
 */
const setup = (channel: Channel): void => {
  channel.pipeline
    .addLast<SmartFox2XCodec>('smartfox', protocol.codec())
    .addLast<PacketDispatcher<Member>>('game', dispatcher)
}

const bluebox = BlueBox.of({
  /**
   * Tunnelled players get the same pipeline
   */
  setup,
})

const server: ServerChannel = await new ServerBootstrap()
  .childHandler(setup)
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

const web: ServerChannel = await new ServerBootstrap()
  .childHandler((channel: Channel): void => {
    channel.pipeline
      .addLast<HttpServerCodec>('http', new HttpServerCodec())
      .addLast<HttpObjectAggregator>('body', new HttpObjectAggregator(65_536))
      .addLast<WebHandler>(
        'web',
        new WebHandler({
          /**
           * Where tunnelled players live
           */
          bluebox,
          /**
           * Finds the session a key is for
           */
          sessions: zones,
        }),
      )
  })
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

const datagrams: DatagramChannel = await new DatagramBootstrap()
  .handler<UdpGateway>(udp)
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

/**
 * Posts a form field to the web port and reads the answer
 * @param path where to post
 * @param field name of the form field
 * @param value what the field holds
 */
const post = async (
  path: string,
  field: string,
  value: string,
): Promise<string> => {
  const response = await fetch(`http://127.0.0.1:${String(web.port)}${path}`, {
    /**
     * Forms are posted
     */
    method: 'POST',
    /**
     * One form field
     */
    body: new URLSearchParams({ [field]: value }),
  })

  return response.text()
}

/**
 * Posts a tunnel command with the whole URL on the request line
 * @param command what the form field holds
 */
const postAbsolute = async (command: string): Promise<string> => {
  const body = new URLSearchParams({ [BlueBox.field]: command }).toString()
  const answer = Promise.withResolvers<string>()
  const socket = await Bun.connect<undefined>({
    /**
     * Loopback only
     */
    hostname: '127.0.0.1',
    /**
     * The web port
     */
    port: web.port,
    /**
     * Keeps the first chunk the server writes
     */
    socket: {
      /**
       * Hands the response over
       * @param _socket the connection
       * @param bytes what arrived
       */
      data(_socket: unknown, bytes: Buffer): void {
        answer.resolve(bytes.toString())
      },
    },
  })

  socket.write(
    [
      `POST http://127.0.0.1:${String(web.port)}${BlueBox.path} HTTP/1.1`,
      `Host: 127.0.0.1:${String(web.port)}`,
      'Connection: close',
      'Content-Type: application/x-www-form-urlencoded',
      `Content-Length: ${String(body.length)}`,
      '',
      body,
    ].join('\r\n'),
  )

  const text = await answer.promise
  socket.end()

  return text.slice(text.indexOf('\r\n\r\n') + 4)
}

afterAll(async (): Promise<void> => {
  await zones.shutdown()
  await bluebox.shutdown()
  await Promise.all([server.close(), web.close(), datagrams.close()])
})

describe('SmartFoxServer 2X on sockets, HTTP and datagrams', (): void => {
  test('encrypts a session with the key from the web port', async (): Promise<void> => {
    const visitor = await Visitor.connect(server.port)
    const secret = await post(
      WebHandler.cryptoPath,
      WebHandler.tokenField,
      visitor.token,
    )
    if (visitor.channel === null) throw new Error('Channel is missing')

    SmartFox2XCodec.secure(visitor.channel, PacketCipher.parse(secret))
    await visitor.login('eve')

    visitor.send(
      ExtensionRequest.of(
        'echo',
        SfsObject.of().putUtfString('long', 'x'.repeat(2000)),
      ),
    )
    const echoed = await visitor.next<ExtensionResponse>(ExtensionResponse)
    expect<number | undefined>(echoed.params.getUtfString('long')?.length).toBe(
      2000,
    )

    await visitor.quit()
  })

  test('tunnels a session through BlueBox', async (): Promise<void> => {
    const [, id = ''] = (
      await post(BlueBox.path, BlueBox.field, 'null|connect|null')
    ).split('|')
    const handshake = SmartFox2X.client().encode(
      HandshakeRequest.of('1.7.5', 'test'),
    )
    if (handshake === null) throw new Error('Packet is unknown')

    const sent = await post(
      BlueBox.path,
      BlueBox.field,
      `${id}|data|${Buffer.from(handshake).toString('base64')}`,
    )
    const [command, data = ''] = (
      await post(BlueBox.path, BlueBox.field, `${id}|poll|null`)
    ).split('|')
    expect<unknown[]>([
      sent,
      command,
      Visitor.open(Buffer.from(data, 'base64')) instanceof HandshakeResponse,
      await post(BlueBox.path, BlueBox.field, 'nobody|poll|null'),
    ]).toEqual(['', 'poll', true, BlueBox.lost])

    await post(BlueBox.path, BlueBox.field, `${id}|disconnect|null`)
    expect<number>(bluebox.size).toBe(0)

    const [opened, other = ''] = (
      await postAbsolute('null|connect|null')
    ).split('|')
    expect<unknown[]>([opened, other.length > 0]).toEqual(['connect', true])

    await post(BlueBox.path, BlueBox.field, `${other}|disconnect|null`)
  })

  test('carries extension messages as datagrams', async (): Promise<void> => {
    const visitor = await Visitor.named(server.port, 'ursula')
    const postbox = await Postbox.open()
    const client = SmartFox2X.client()
    const port = datagrams.localAddress.port

    postbox.send(
      client.frame(
        client.serializer.encode(
          SfsObject.of()
            .putByte('c', 1)
            .putByte('h', 1)
            .putLong('i', 0n)
            .putInt('u', visitor.id),
        ),
      ),
      port,
    )
    const greeting = await postbox.next()
    expect<boolean>(
      client.unwrap(greeting[0] ?? 0, greeting.subarray(3)).has('h'),
    ).toBe(true)

    const payload = client.payload(
      ExtensionRequest.of('echo', SfsObject.of().putInt('n', 7)),
      1n,
      visitor.id,
    )
    if (payload === null) throw new Error('Packet is unknown')

    postbox.send(client.frame(payload, null, true), port)
    const echoed = Visitor.open(await postbox.next())
    expect<unknown>(
      echoed instanceof ExtensionResponse ? echoed.params.getInt('n') : null,
    ).toBe(7)

    await postbox.stop()
    await visitor.quit()
  })

  test('gives a lost player their session back', async (): Promise<void> => {
    const carol = await Visitor.named(server.port, 'carol')
    const dave = await Visitor.named(server.port, 'dave')

    carol.send(JoinRoomRequest.of(null, 'Lobby'))
    const lobby = (await carol.next<JoinRoomResponse>(JoinRoomResponse)).room
    if (lobby === null) throw new Error('Room is missing')

    dave.send(JoinRoomRequest.of(null, 'Lobby'))
    await dave.next<JoinRoomResponse>(JoinRoomResponse)

    carol.send(PingPongRequest.of())
    await carol.next<PingPongResponse>(PingPongResponse)
    await carol.quit()
    const back = await Visitor.connect(server.port, carol.token)
    await back.next<HandshakeResponse>(HandshakeResponse)

    dave.send(
      GenericMessageRequest.publicMessage('still there?', lobby.id, dave.id),
    )
    const heard = await back.next<GenericMessageResponse>(
      GenericMessageResponse,
    )
    expect<string>(heard.message).toBe('still there?')

    const stranger = await Visitor.connect(server.port, 'no such token')
    await stranger.next<ReconnectionFailureEvent>(ReconnectionFailureEvent)
    await stranger.gone

    await Promise.all([back.quit(), dave.quit()])
  })

  test('leaves the hanging up to a player who says goodbye', async (): Promise<void> => {
    const leaver = await Visitor.named(server.port, 'lena')
    const stayer = await Visitor.named(server.port, 'stan')

    leaver.send(JoinRoomRequest.of(null, 'Lobby'))
    await leaver.next<JoinRoomResponse>(JoinRoomResponse)
    stayer.send(JoinRoomRequest.of(null, 'Lobby'))
    await stayer.next<JoinRoomResponse>(JoinRoomResponse)

    leaver.send(ManualDisconnectionRequest.of())
    leaver.send(PingPongRequest.of())
    await leaver.next<PingPongResponse>(PingPongResponse)
    await leaver.quit()

    const lost = await stayer.next<UserLostEvent>(UserLostEvent)
    expect<number>(lost.user).toBe(leaver.id)

    const tunnelled = await Poller.connect(web.port, web.port)
    await tunnelled.send(web.port, LoginRequest.of('game', 'tess'))
    const tess = await tunnelled.next<LoginResponse>(web.port, LoginResponse)
    await tunnelled.send(web.port, JoinRoomRequest.of(null, 'Lobby'))
    await tunnelled.next<JoinRoomResponse>(web.port, JoinRoomResponse)
    await stayer.next<UserEnterRoomEvent>(UserEnterRoomEvent)

    await tunnelled.send(web.port, ManualDisconnectionRequest.of())
    const dropped = await stayer.next<UserLostEvent>(UserLostEvent)
    expect<number>(dropped.user).toBe(tess.id)

    await stayer.quit()
  })

  test('kicks and bans players', async (): Promise<void> => {
    const admin = await Visitor.named(server.port, 'admin')
    const kicked = await Visitor.named(server.port, 'kevin')
    const banned = await Visitor.named(server.port, 'barry')

    admin.send(KickUserRequest.of(kicked.id, 'Out you go', 0))
    const notice = await kicked.next<GenericMessageResponse>(
      GenericMessageResponse,
    )
    const kick = await kicked.next<ClientDisconnectionEvent>(
      ClientDisconnectionEvent,
    )
    await kicked.gone
    expect<unknown[]>([notice.message, kick.reason]).toEqual([
      'Out you go',
      DisconnectionReason.KICK,
    ])

    admin.send(BanUserRequest.of(banned.id, 'And stay out', undefined, 0))
    const ban = await banned.next<ClientDisconnectionEvent>(
      ClientDisconnectionEvent,
    )
    await banned.gone

    const retry = await Visitor.connect(server.port)
    const refused = await retry.login('barry')
    expect<unknown[]>([ban.reason, refused.error?.code]).toEqual([
      DisconnectionReason.BAN,
      4,
    ])

    await Promise.all([admin.quit(), retry.quit()])
  })

  test('invites players to private games', async (): Promise<void> => {
    const host = await Visitor.named(server.port, 'harriet')
    const guest = await Visitor.named(server.port, 'gus')

    host.send(
      CreateSFSGameRequest.of(
        RoomSettingsFormat.defaults('Duel', {
          /**
           * Players get seat numbers
           */
          isGame: true,
          /**
           * Two players
           */
          maxUsers: 2,
          /**
           * Only the guest is let in
           */
          game: RoomSettingsFormat.game({
            /**
             * Invitation only
             */
            isPublic: false,
            /**
             * Who gets an invitation
             */
            invitedPlayers: [guest.id],
          }),
        }),
      ),
    )
    const invitation = await guest.next<InvitationEvent>(InvitationEvent)
    expect<number>(invitation.inviterId).toBe(host.id)

    guest.send(InvitationReplyRequest.of(invitation.id, 0))
    const joined = await guest.next<JoinRoomResponse>(JoinRoomResponse)
    expect<string | undefined>(joined.room?.name).toBe('Duel')

    guest.send(QuickJoinGameRequest.of(null, ['nowhere'], null))
    const missed = await guest.next<QuickJoinGameResponse>(
      QuickJoinGameResponse,
    )
    expect<number | undefined>(missed.error?.code).toBe(41)

    await Promise.all([host.quit(), guest.quit()])
  })

  test('tells players in an open world who is near', async (): Promise<void> => {
    const near = await Visitor.named(server.port, 'nora')
    const far = await Visitor.named(server.port, 'felix')

    near.send(JoinRoomRequest.of(null, 'World'))
    const world = (await near.next<JoinRoomResponse>(JoinRoomResponse)).room
    if (world === null) throw new Error('Room is missing')

    far.send(JoinRoomRequest.of(null, 'World'))
    const entered = await far.next<JoinRoomResponse>(JoinRoomResponse)
    expect<string[]>(
      entered.occupants.map((occupant): string => occupant.user.name),
    ).toEqual(['felix'])

    near.send(SetUserPositionRequest.of(Vec3D.ints(0, 0), world.id))
    far.send(SetUserPositionRequest.of(Vec3D.ints(5, 5), world.id))
    const met = await near.next<SetUserPositionResponse>(
      SetUserPositionResponse,
    )
    expect<string[]>(
      met.addedUsers.map((added): string => added.user.name),
    ).toEqual(['felix'])

    far.send(SetUserPositionRequest.of(Vec3D.ints(100, 100), world.id))
    const parted = await near.next<SetUserPositionResponse>(
      SetUserPositionResponse,
    )
    expect<number[]>([...parted.removedUsers]).toEqual([far.id])

    await Promise.all([near.quit(), far.quit()])
  })
})
