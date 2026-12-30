import { afterEach, expect, spyOn, test } from 'bun:test'
import { once } from 'node:events'
import { connect } from 'node:net'
import { ReliableBootstrap, ShutdownEvent } from '@netifyjs/netify'

import {
  BinaryProtocol,
  Closed,
  Field,
  Packet,
  PacketDispatcher,
  ProtocolClient,
  ProtocolServer,
  when,
  type Role,
  type Session,
} from '../../src/index.ts'
import { Hello, Resume } from '../../src/control/index.ts'
import { resumeFeature } from '../../src/session/resume/feature/index.ts'
import { returnFeature } from '../../src/session/resume/return/index.ts'
import { TestPorts } from '../fixtures/ports/index.ts'

/**
 * Line of chat
 * @class
 */
class Chat extends Packet.of({ text: Field.string({ max: 32 }) }) {}

/**
 * Says goodbye on shutdown
 * @class
 */
class Lobby {
  /**
   * Sessions that ended
   */
  public closed = 0

  /**
   * @param session who's being drained
   */
  @when<ShutdownEvent>(ShutdownEvent)
  public async leave(session: Session): Promise<void> {
    session.send(Chat.of({ text: 'bye' }))
    await session.close()
  }

  /**
   * Counts who left
   */
  @when<Closed>(Closed)
  public gone(): void {
    this.closed += 1
  }
}

const build = (role: Role): BinaryProtocol =>
  BinaryProtocol.of({ role, length: 2, opcode: 1 }).add<Chat>(1, Chat)

const until = async (check: () => boolean): Promise<void> => {
  const end = performance.now() + 4000
  while (!check()) {
    if (performance.now() > end) throw new Error('Timed out')

    await new Promise<void>((resolve: () => void): void => {
      setTimeout(resolve, 5)
    })
  }
}

const cleanups: (() => unknown)[] = []

afterEach(async (): Promise<void> => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

test('refuses client protocols and an empty list', async () => {
  const dispatcher = PacketDispatcher.of()
  const failures = await Promise.allSettled([
    ProtocolServer.listen({
      protocol: build('client'),
      dispatcher,
      tcp: { port: 0 },
    }),
    ProtocolServer.listen({ protocol: build('server'), dispatcher }),
  ])
  expect(
    failures.map((failure): unknown =>
      failure.status === 'rejected' ? String(failure.reason) : null,
    ),
  ).toEqual([
    'Error: Protocol is not for servers',
    'Error: Nothing to listen on',
  ])
})

test('one failed bind closes the listeners that worked', async () => {
  const dispatcher = PacketDispatcher.of()
  const first = await ProtocolServer.listen({
    protocol: build('server'),
    dispatcher,
    websocket: { hostname: '127.0.0.1', port: 0 },
  })
  cleanups.push((): Promise<void> => first.close())

  const port = await new TestPorts().take()
  const [failure] = await Promise.allSettled([
    ProtocolServer.listen({
      protocol: build('server'),
      dispatcher,
      tcp: { hostname: '127.0.0.1', port: first.websocket?.port ?? 0 },
      udp: { hostname: '127.0.0.1', port },
    }),
  ])
  expect(failure.status).toBe('rejected')

  const again = await ProtocolServer.listen({
    protocol: build('server'),
    dispatcher,
    udp: { hostname: '127.0.0.1', port },
  })
  cleanups.push((): Promise<void> => again.close())
  expect(again.udp?.port).toBe(port)
})

test('drains players on every transport', async () => {
  const lobby = new Lobby()
  const seen: string[] = []
  const server = await ProtocolServer.listen({
    protocol: build('server'),
    dispatcher: PacketDispatcher.of().add<Lobby>(lobby),
    tcp: { port: 0, setup: (): void => void seen.push('tcp') },
    websocket: { port: 0, setup: (): void => void seen.push('ws') },
    udp: { port: 0, setup: (): void => void seen.push('udp') },
  })
  cleanups.push((): Promise<void> => server.close())

  const urls = [
    `tcp://127.0.0.1:${String(server.tcp?.port ?? 0)}`,
    `ws://127.0.0.1:${String(server.websocket?.port ?? 0)}`,
    `udp://127.0.0.1:${String(server.udp?.port ?? 0)}`,
  ]
  const byes: Promise<Chat>[] = []
  for (const url of urls) {
    const client = ProtocolClient.connect(url, {
      protocol: build('client'),
      reconnect: false,
    })
    cleanups.push((): void => {
      client.close()
    })
    byes.push(client.inbox().next<Chat>(Chat))
    await client.ready
  }

  expect(server.connections).toBe(3)
  await expect(server.udp?.drain({ timeout: -1 })).rejects.toThrow(
    'Timeout is invalid',
  )
  await server.drain({ timeout: 2000 })
  expect((await Promise.all(byes)).map((bye): string => bye.text)).toEqual([
    'bye',
    'bye',
    'bye',
  ])
  expect(lobby.closed).toBe(3)
  expect(seen.toSorted()).toEqual(['tcp', 'udp', 'ws'])
})

test('hangs up on clients that never finish the handshake', async () => {
  const lookups: PromiseWithResolvers<null>[] = []
  const make = (role: Role): BinaryProtocol =>
    build(role).versioned({ version: 1 }).resumable()
  const server = await ProtocolServer.listen({
    protocol: make('server'),
    dispatcher: PacketDispatcher.of(),
    handshakeTimeout: 200,
    sessions: {
      put: (): Promise<void> => Promise.resolve(),
      take: (): Promise<null> => {
        const lookup = Promise.withResolvers<null>()
        lookups.push(lookup)
        return lookup.promise
      },
    },
    tcp: { port: 0 },
    websocket: { port: 0 },
    udp: { port: 0 },
  })
  cleanups.push((): Promise<void> => server.close())

  const { tcp, websocket, udp } = server
  if (tcp === null || websocket === null || udp === null) {
    throw new Error('No listener')
  }

  const silent = connect(tcp.port, '127.0.0.1')
  const socket = new WebSocket(`ws://127.0.0.1:${String(websocket.port)}`)
  const peer = await new ReliableBootstrap().connect({
    hostname: '127.0.0.1',
    port: udp.port,
  })
  cleanups.push((): Promise<void> => peer.channel.close())

  const slow = connect(tcp.port, '127.0.0.1')
  const client = make('client')
  const hello = Hello.of({
    newest: 1,
    oldest: 1,
    features: [resumeFeature, returnFeature],
  })
  slow.write(client.encode(hello) ?? '')
  slow.write(
    client.encode(Resume.of({ token: 'a'.repeat(22), marks: [] })) ?? '',
  )
  const player = ProtocolClient.connect(`tcp://127.0.0.1:${String(tcp.port)}`, {
    protocol: make('client'),
  })
  cleanups.push((): void => {
    player.close()
    slow.destroy()
  })

  const started = performance.now()
  await Promise.all([
    player.ready,
    once(silent.resume(), 'close'),
    once(socket, 'close'),
  ])
  await until((): boolean => udp.connections === 0)
  expect(performance.now() - started).toBeGreaterThan(150)

  await until((): boolean => performance.now() - started > 600)
  expect(player.connected).toBe(true)
  expect(slow.destroyed).toBe(false)
  expect(lookups.length).toBe(1)

  const stuck = connect(tcp.port, '127.0.0.1')
  cleanups.push((): void => {
    stuck.destroy()
  })
  stuck.write(client.encode(hello) ?? '')
  stuck.write(
    client.encode(Resume.of({ token: 'b'.repeat(22), marks: [] })) ?? '',
  )
  await until((): boolean => lookups.length === 2)

  lookups[0]?.resolve(null)
  await until((): boolean => server.protocol.resume?.size === 2)

  const later = performance.now() + 31_000
  const clock = spyOn(performance, 'now').mockReturnValue(later)
  cleanups.push((): void => {
    clock.mockRestore()
  })
  await once(stuck.resume(), 'close')
  clock.mockRestore()
  expect(player.connected).toBe(true)

  await expect(
    ProtocolServer.listen({
      protocol: make('server'),
      dispatcher: PacketDispatcher.of(),
      handshakeTimeout: -1,
      tcp: { port: 0 },
    }),
  ).rejects.toThrow('Handshake timeout is invalid')
})
