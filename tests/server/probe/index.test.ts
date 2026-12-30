import { afterEach, expect, test } from 'bun:test'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'

import {
  BinaryProtocol,
  Field,
  Opened,
  Packet,
  PacketDispatcher,
  ProtocolClient,
  ProtocolServer,
  ProtocolTest,
  on,
  when,
  type PacketGroup,
  type ProbedPacket,
  type Protocol,
  type Role,
  type Session,
} from '../../../src/index.ts'
import { ServerProbe } from '../../../src/server/probe/index.ts'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/**
 * What a player says
 * @class
 */
class Say extends Packet.of({ text: Field.string() }) {}

/**
 * What everyone hears
 * @class
 */
class Heard extends Packet.of({ text: Field.string() }) {}

const build = (role: Role): Protocol =>
  BinaryProtocol.of({ role, length: 2, opcode: 1 })
    .add<Say>(1, Say)
    .add<Heard>(2, Heard)

/**
 * Somewhere to talk
 * @class
 */
class Chat {
  /**
   * Everyone here
   */
  public readonly group: PacketGroup

  /**
   * Everyone in the order they came
   */
  public readonly sessions: Session[]

  /**
   * @param group everyone here
   */
  public constructor(group: PacketGroup) {
    this.group = group
    this.sessions = []
  }

  /**
   * Lets a player in
   * @param session who it is
   */
  @when(Opened)
  public join(session: Session): void {
    this.group.add(session)
    this.sessions.push(session)
  }

  /**
   * Passes on what someone says
   * @param session who said it
   * @param packet what they said
   */
  @on(Say)
  public async say(session: Session, packet: Say): Promise<void> {
    if (packet.text === 'bad') throw new Error('Mind your words')

    await Promise.resolve()
    this.group.send(Heard.of({ text: packet.text }), session)
    this.group.sendWhere(
      Heard.of({ text: packet.text }),
      (one: Session): boolean => one === session,
    )
    session.send(Heard.of({ text: 'ok' }))
  }
}

/**
 * Hears players out
 * @class
 */
class Listener {
  /**
   * Hears one thing
   */
  @on(Say)
  public say(): void {
    return
  }
}

const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + 5000
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out')

    await new Promise<void>((resolve): void => {
      setTimeout(resolve, 5)
    })
  }
}

const find = (
  packets: readonly ProbedPacket[],
  name: string,
): ProbedPacket | undefined =>
  packets.find((packet: ProbedPacket): boolean => packet.name === name)

test('counts what goes in and out and keeps the latest', async () => {
  const servers: unknown[] = []
  const listen = (server: unknown): void => {
    servers.push(server)
  }
  subscribe('netifyjs:server', listen)

  const protocol = build('server')
  const chat = new Chat(protocol.group())
  const local = { hostname: '127.0.0.1', port: 0 }
  const server = await ProtocolServer.listen({
    protocol,
    dispatcher: PacketDispatcher.of().add<Chat>(chat),
    tcp: local,
    websocket: local,
    udp: local,
  })
  unsubscribe('netifyjs:server', listen)
  cleanups.push((): Promise<void> => server.close())
  expect(servers).toEqual([server])

  const probe = server.probe(
    (session: Session): string =>
      `number ${String(chat.sessions.indexOf(session))}`,
  )
  const clients = [
    `tcp://127.0.0.1:${String(server.tcp?.port)}`,
    `ws://127.0.0.1:${String(server.websocket?.port)}`,
    `udp://127.0.0.1:${String(server.udp?.port)}`,
  ].map((url: string): ProtocolClient => {
    const client = ProtocolClient.connect(url, { protocol: build('client') })
    cleanups.push((): void => {
      client.close()
    })
    return client
  })
  await until(
    (): boolean =>
      chat.sessions.length === 3 &&
      clients.every((client: ProtocolClient): boolean => client.connected),
  )

  const talk = async (): Promise<ProbedPacket[]> => {
    for (const client of clients) client.send(Say.of({ text: 'hello' }))

    const seen: ProbedPacket[] = []
    await until((): boolean => {
      seen.push(...probe.packets('Heard'))
      const last = seen.findLast(({ name }): boolean => name === 'Heard')
      return (last?.recent.length ?? 0) >= 9
    })
    return seen
  }

  const packets = await talk()
  const heard = packets.findLast(({ name }): boolean => name === 'Heard')
  expect(heard).toMatchObject({
    direction: 'out',
    isBuiltIn: false,
    failures: 0,
  })
  expect(heard?.recent.map(({ who }): string => who).toSorted()).toEqual([
    ...Array<string>(6).fill('1 connection'),
    ...Array<string>(3).fill('2 connections'),
  ])
  expect(
    heard?.recent.find(({ bytes }): boolean => bytes === 10)?.fields,
  ).toEqual([['text', 'hello']])
  expect(find(packets, 'Say')).toMatchObject({ direction: 'in', recent: [] })

  probe.pick(chat.sessions[0] ?? null)
  clients[0]?.send(Say.of({ text: 'hi' }))
  clients[1]?.send(Say.of({ text: 'hi' }))
  let own: ProbedPacket | undefined
  await until((): boolean => {
    own = find(probe.packets('Heard'), 'Heard')
    return own?.recent.length === 3
  })
  expect(own?.recent.every(({ who }): boolean => who === 'number 0')).toBe(true)

  probe.end()
  expect(protocol.watchers).toBeNull()
})

test('looks closely at a few packets it can only read', () => {
  const add = (role: Role): Protocol =>
    BinaryProtocol.of({ role, length: 2, opcode: 1 }).add<Say>(1, Say, 'client')
  const protocol = add('server')
  const dispatcher = PacketDispatcher.of().add<Listener>(new Listener())
  const client = ProtocolTest.open({
    protocol,
    dispatcher,
    client: add('client'),
  })
  const probe = new ServerProbe(protocol, dispatcher, (): null => null)
  for (let count = 0; count < 30; count++) client.send(Say.of({ text: 'hi' }))

  expect(find(probe.packets('Say'), 'Say')?.recent).toHaveLength(20)
  client.send(Say.of({ text: 'hi' }))
  expect(find(probe.packets('Say'), 'Say')?.recent).toHaveLength(21)

  probe.end()
  expect(probe.packets()).toEqual([])
})

test('knows the session behind each connection and what to call it', async () => {
  const chat = new Chat(build('server').group())
  const server = await ProtocolServer.listen({
    protocol: build('server'),
    dispatcher: PacketDispatcher.of().add<Chat>(chat),
    nameOf: ({ user }: Session): string | null =>
      typeof user === 'number' ? `number ${String(user)}` : null,
    tcp: { hostname: '127.0.0.1', port: 0 },
    websocket: { hostname: '127.0.0.1', port: 0 },
    udp: { hostname: '127.0.0.1', port: 0 },
  })
  cleanups.push((): Promise<void> => server.close())

  const { tcp, websocket, udp } = server
  for (const url of [
    `tcp://127.0.0.1:${String(tcp?.port)}`,
    `ws://127.0.0.1:${String(websocket?.port)}`,
    `udp://127.0.0.1:${String(udp?.port)}`,
  ]) {
    const client = ProtocolClient.connect(url, { protocol: build('client') })
    cleanups.push((): void => {
      client.close()
    })

    await client.ready
    client.send(Say.of({ text: 'hi' }))
  }

  await until((): boolean => chat.sessions.length === 3)
  const probes = [tcp?.probe(), websocket?.probe(), udp?.channel.probe()]
  const found = probes.flatMap((probe) =>
    (probe?.connections() ?? []).map(({ source }) => server.sessionOf(source)),
  )

  expect(new Set<unknown>(found)).toEqual(new Set<unknown>(chat.sessions))
  const [first, second, third] = chat.sessions
  if (first === undefined || second === undefined || third === undefined) {
    throw new Error('No sessions')
  }

  first.user = 7
  second.user = { name: 'ada' }
  expect(server.nameOf(first)).toBe('number 7')
  expect(server.nameOf(second)).toBe('ada')
  expect(server.nameOf(third)).toBe(null)
})
