import { describe, expect, test } from 'bun:test'

import {
  HttpObjectAggregator,
  HttpServerCodec,
  ServerBootstrap,
  type Channel,
  type ServerChannel,
} from '@netifyjs/netify'

import { PacketDispatcher } from '../../../../src/index.ts'
import {
  BlueBox,
  WebHandler,
  JoinAccepted,
  JoinRoomRequest,
  PublicMessage,
  PublicMessageRequest,
  SmartFoxPro,
  type SmartFoxProCodec,
  type User,
  UserEntered,
  Zones,
} from '../../../../src/smartfox/pro/index.ts'
import { Player } from '../../../fixtures/player/index.ts'

const protocol = SmartFoxPro.server()
const zones = Zones.of(protocol, {
  /**
   * The one zone under test
   */
  game: {
    /**
     * A room for both kinds of player
     */
    rooms: [
      {
        /**
         * Shown in the room list
         */
        name: 'Lobby',
        /**
         * Most players inside
         */
        maxUsers: 10,
      },
    ],
    /**
     * Short enough to keep the test quick
     */
    kickDelay: 10,
  },
})
const dispatcher = zones.serve(PacketDispatcher.of<User>())

/**
 * The pipeline every player gets, tunnelled or on a socket
 * @param channel a new connection
 */
const setup = (channel: Channel): void => {
  channel.pipeline
    .addLast<SmartFoxProCodec>('smartfox', protocol.codec())
    .addLast<PacketDispatcher<User>>('zone', dispatcher)
}

const bluebox = BlueBox.of({
  /**
   * Same pipeline as socket players
   */
  setup,
  /**
   * Short enough to see a session expire
   */
  timeout: 200,
})

const sockets: ServerChannel = await new ServerBootstrap()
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
        'bluebox',
        new WebHandler({
          /**
           * Where tunnelled players live
           */
          bluebox,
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

/**
 * Posts one tunnel request the way the Flash client does
 * @param value session id and message
 */
const post = async (value: string): Promise<string> => {
  const response = await fetch(
    `http://127.0.0.1:${String(web.port)}${BlueBox.path}`,
    {
      /**
       * The tunnel only takes posts
       */
      method: 'POST',
      /**
       * A form with the one field the client sends
       */
      body: new URLSearchParams({
        /**
         * Session id and message
         */
        sfsHttp: value,
      }),
    },
  )

  return response.text()
}

/**
 * Posts one tunnel request the way the .NET client does
 * @param value session id and message
 */
const raw = async (value: string): Promise<string> => {
  const response = await fetch(
    `http://127.0.0.1:${String(web.port)}${BlueBox.path}`,
    {
      /**
       * The tunnel only takes posts
       */
      method: 'POST',
      /**
       * The field with nothing escaped
       */
      body: `sfsHttp=${value}`,
    },
  )

  return response.text()
}

describe('BlueBox', (): void => {
  test('tunnels a whole session next to socket players', async (): Promise<void> => {
    const handshake = await post('connect')
    const id = handshake.slice(1)
    expect<[string, number]>([handshake.charAt(0), id.length]).toEqual([
      '#',
      32,
    ])

    expect<string[]>([
      await post(
        `${id}<msg t='sys'><body action='verChk' r='0'><ver v='166' /></body></msg>`,
      ),
      await post(`${id}poll`),
      await post(`${id}poll`),
    ]).toEqual([
      '',
      "<msg t='sys'><body action='apiOK' r='0'></body></msg>\n",
      'ok',
    ])

    await post(
      `${id}<msg t='sys'><body action='login' r='0'><login z='game'><nick><![CDATA[web]]></nick><pword><![CDATA[]]></pword></login></body></msg>`,
    )
    expect<boolean>((await post(`${id}poll`)).includes("action='logOK'")).toBe(
      true,
    )

    const ann = await Player.named(sockets.port, 'ann')
    ann.send(JoinRoomRequest.of(-1, 1, '', false, false, -1))
    await ann.next<JoinAccepted>(JoinAccepted)

    await post(
      `${id}<msg t='sys'><body action='joinRoom' r='-1'><room id='1' pwd='' spec='0' leave='0' old='-1' /></body></msg>`,
    )
    expect<string>((await ann.next<UserEntered>(UserEntered)).user.name).toBe(
      'web',
    )
    expect<boolean>((await post(`${id}poll`)).includes("action='joinOK'")).toBe(
      true,
    )

    ann.send(PublicMessageRequest.of(1, 'hi web'))
    await ann.next<PublicMessage>(PublicMessage)
    const heard = await post(`${id}poll`)
    expect<[boolean, boolean]>([
      heard.includes("action='pubMsg'"),
      heard.includes('hi web'),
    ]).toEqual([true, true])

    const tunnelled = zones.get('game').find('web')
    if (tunnelled === null) throw new Error('Tunnelled user is missing')
    zones.get('game').kick(tunnelled, 'Bye')
    await Bun.sleep(40)

    expect<boolean>((await post(`${id}poll`)).includes('Bye')).toBe(true)
    expect<string[]>([
      await post(`${id}poll`),
      await post(`${id}poll`),
    ]).toEqual([BlueBox.lost, BlueBox.lost])
    expect<number>(zones.get('game').users.size).toBe(1)

    await ann.quit()
  })

  test('takes posts with no URL encoding', async (): Promise<void> => {
    const id = (await raw('connect')).slice(1)
    await raw(
      `${id}<msg t='sys'><body action='login' r='0'><login z='game'><nick><![CDATA[net]]></nick><pword><![CDATA[]]></pword></login></body></msg>`,
    )
    await raw(
      `${id}<msg t='sys'><body action='joinRoom' r='-1'><room id='1' pwd='' spec='0' leave='0' old='-1' /></body></msg>`,
    )

    const ann = await Player.named(sockets.port, 'ann')
    ann.send(JoinRoomRequest.of(-1, 1, '', false, false, -1))
    await ann.next<JoinAccepted>(JoinAccepted)

    await raw(
      `${id}<msg t='sys'><body action='pubMsg' r='1'><txt><![CDATA[1 + 1 &lt;&amp;&gt; 100%]]></txt></body></msg>`,
    )
    expect<string>((await ann.next<PublicMessage>(PublicMessage)).text).toBe(
      '1 + 1 <&> 100%',
    )

    expect<string>(await raw(`${id}%xt%zone%move%1%10%`)).toBe('')
    await raw(`${id}disconnect`)
    expect<string>(await raw(`${id}poll`)).toBe(BlueBox.lost)

    await ann.quit()
  })

  test('drops a session that stops polling and serves the policy file', async (): Promise<void> => {
    const id = (await post('connect')).slice(1)
    await post(
      `${id}<msg t='sys'><body action='login' r='0'><login z='game'><nick><![CDATA[idle]]></nick><pword><![CDATA[]]></pword></login></body></msg>`,
    )
    expect<number>(bluebox.size).toBe(1)

    await Bun.sleep(350)
    expect<[number, User | null, string]>([
      bluebox.size,
      zones.get('game').find('idle'),
      await post(`${id}poll`),
    ]).toEqual([0, null, BlueBox.lost])

    const policy = await fetch(
      `http://127.0.0.1:${String(web.port)}/crossdomain.xml`,
    )
    const missing = await fetch(`http://127.0.0.1:${String(web.port)}/nothing`)
    expect<[string, number]>([await policy.text(), missing.status]).toEqual([
      SmartFoxPro.defaultPolicy,
      404,
    ])

    await bluebox.shutdown()
    await Promise.all([sockets.close(), web.close()])
  })
})
