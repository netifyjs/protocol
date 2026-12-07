import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  AttributeKey,
  FileDiscovery,
  InboundHandlerAdapter,
  ServerBootstrap,
  ShardLink,
  ShardSlots,
  type Channel,
  type ChannelHandler,
  type HandlerContext,
  type ServerChannel,
} from '@netifyjs/netify'

import {
  Mesh,
  type Reach,
  type ScopeKeeper,
  type Portable,
} from '../../../src/scale/index.ts'
import { Caller } from '../../fixtures/caller/index.ts'
import { Harbour } from '../../fixtures/harbour/index.ts'
import { LineCodec, LineProtocol } from '../../fixtures/lines/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'

/**
 * A hall and the lines said in it
 */
type Hall = {
  /**
   * Who's standing there
   */
  readonly guests: Channel[]

  /**
   * Lines said so far
   */
  said: number
}

/**
 * A chat server whose halls move between shards with everyone in them
 * @class
 */
class Lobby
  extends InboundHandlerAdapter
  implements Portable<string>, ScopeKeeper
{
  /**
   * The name a connection goes by
   */
  private static readonly called: AttributeKey<string> =
    new AttributeKey<string>('lobby:name')

  /**
   * Writes the lines
   */
  private readonly protocol: LineProtocol

  /**
   * Halls this shard serves
   */
  private readonly halls: Map<string, Hall>

  /**
   * The hall each guest stands in
   */
  private readonly standing: Map<Channel, string>

  /**
   * Keeps the halls on their shards
   */
  public readonly mesh: Mesh<string>

  /**
   * @param link connects the shards
   */
  public constructor(link: ShardLink) {
    super()

    this.protocol = new LineProtocol()
    this.halls = new Map<string, Hall>()
    this.standing = new Map<Channel, string>()
    this.mesh = Mesh.of<string>({
      /**
       * Connects the shards
       */
      link,
      /**
       * Keeps the lobby's messages apart
       */
      topic: 'tests:lobby',
      /**
       * Names travel with their session
       */
      portable: this,
      /**
       * Moved sessions get the same pipeline
       * @param channel a session that moved here
       */
      setup: (channel: Channel): void => {
        this.setup(channel)
      },
      /**
       * Halls move with everyone in them
       */
      keeper: this,
      /**
       * Quick to settle, with no balancing
       */
      slots: { settle: 100, interval: 100, balance: false },
      /**
       * Keeps the noise down
       */
      logger: new Notes(),
    })
  }

  /**
   * Gives a connection the lobby's pipeline
   * @param channel a new connection
   */
  public setup(channel: Channel): void {
    channel.pipeline
      .addLast<LineCodec>('lines', this.protocol.codec())
      .addLast<Lobby>('lobby', this)
  }

  /**
   * Halls in a slot
   * @param slot the slot
   */
  public scopesIn(slot: number): readonly string[] {
    return [...this.halls.keys()].filter(
      (hall: string): boolean => ShardSlots.slotOf(hall) === slot,
    )
  }

  /**
   * Everyone in a hall
   * @param scope the hall
   */
  public sessionsOf(scope: string): readonly Channel[] {
    return this.halls.get(scope)?.guests ?? []
  }

  /**
   * How many lines were said
   * @param scope the hall
   */
  public pack(scope: string): Uint8Array {
    return new TextEncoder().encode(String(this.halls.get(scope)?.said ?? 0))
  }

  /**
   * Opens a hall that moved here
   * @param scope the hall
   * @param bytes lines said so far
   * @param sessions everyone in it
   */
  public unpack(
    scope: string,
    bytes: Uint8Array,
    sessions: readonly Channel[],
  ): void {
    const said = Number(new TextDecoder().decode(bytes))
    this.halls.set(scope, { guests: [...sessions], said })
    for (const channel of sessions) this.standing.set(channel, scope)
  }

  /**
   * Lets a hall go
   * @param scope the hall
   */
  public forget(scope: string): void {
    for (const channel of this.halls.get(scope)?.guests ?? []) {
      this.standing.delete(channel)
    }

    this.halls.delete(scope)
  }

  /**
   * The name a session takes along
   * @param channel the connection that's moving
   */
  public carry(channel: Channel): string {
    return channel.attributes.get<string>(Lobby.called) ?? ''
  }

  /**
   * Gives a moved session its name
   * @param channel the connection on this shard
   * @param name who it is
   */
  public adopt(channel: Channel, name: string): void {
    channel.attributes.set<string>(Lobby.called, name)
  }

  /**
   * Whether a handler stops once its session moved
   * @param handler one of the connection's handlers
   */
  public retires(handler: ChannelHandler): boolean {
    return handler instanceof LineCodec || handler === this
  }

  /**
   * Every session takes raw bytes
   */
  public reach(): Reach {
    return 'socket'
  }

  /**
   * A line as bytes
   * @param packet what's being sent
   */
  public encode(packet: unknown): Uint8Array | null {
    return this.protocol.encode(packet)
  }

  /**
   * Runs one line from a client
   * @param context the connection
   * @param message a decoded line
   */
  public override async channelRead(
    context: HandlerContext,
    message: unknown,
  ): Promise<void> {
    if (typeof message !== 'string') return

    const channel = context.channel
    const [command = '', first = '', second = ''] = message.split(' ')
    if (command === 'enter') {
      await this.enter(channel, first, second, message)
      return
    }

    if (command === 'wait') {
      await this.wait(channel, Number(first))
      return
    }

    const hall = this.halls.get(this.standing.get(channel) ?? '')
    if (command !== 'say' || hall === undefined) return

    hall.said += 1
    const name = channel.attributes.get<string>(Lobby.called) ?? ''
    for (const guest of hall.guests) {
      guest.writeAndFlush(`said ${name} ${String(hall.said)} ${first}`)
    }
  }

  /**
   * Takes a guest out of their hall
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): void {
    const name = this.standing.get(context.channel)
    const hall = this.halls.get(name ?? '')
    this.standing.delete(context.channel)
    if (hall !== undefined) {
      hall.guests.splice(hall.guests.indexOf(context.channel), 1)
    }

    context.fireChannelInactive()
  }

  /**
   * Answers after a while, holding the connection's later lines back
   * @param channel the connection
   * @param delay milliseconds to take
   */
  private async wait(channel: Channel, delay: number): Promise<void> {
    channel.pauseReads()
    try {
      await Bun.sleep(delay)
      channel.writeAndFlush('waited')
    } finally {
      channel.resumeReads()
    }
  }

  /**
   * Puts a connection in a hall on the shard serving it
   * @param channel the connection
   * @param hall which hall
   * @param name who to be
   * @param line what the client sent
   */
  private async enter(
    channel: Channel,
    hall: string,
    name: string,
    line: string,
  ): Promise<void> {
    const bytes = this.protocol.encode(line)
    if (bytes !== null && (await this.mesh.move(channel, hall, bytes))) return

    const room = this.halls.get(hall) ?? { guests: [], said: 0 }
    room.guests.push(channel)
    this.halls.set(hall, room)
    this.standing.set(channel, hall)
    channel.attributes.set<string>(Lobby.called, name)
    channel.writeAndFlush(`entered ${hall} ${String(this.mesh.link.id)}`)
  }
}

/**
 * One shard with its server
 */
type Shard = {
  /**
   * The lobby
   */
  readonly lobby: Lobby

  /**
   * Where clients connect
   */
  readonly port: number

  /**
   * The listening server
   */
  readonly server: ServerChannel
}

const running: Shard[] = []
const folders: string[] = []

afterEach(async (): Promise<void> => {
  for (const shard of running.splice(0)) {
    await shard.server.close()
    await shard.lobby.mesh.shutdown()
    await shard.lobby.mesh.link.close()
  }

  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true })
  }
})

/**
 * Writes the member list
 * @param path the file
 * @param sockets the socket of each shard by id
 */
const list = async (
  path: string,
  sockets: readonly string[],
): Promise<void> => {
  await Bun.write(
    path,
    JSON.stringify(
      sockets.map((unix: string, id: number) => ({ id, address: { unix } })),
    ),
  )
}

/**
 * Starts a shard of the lobby
 * @param path the member list
 * @param id this shard
 * @param unix its link socket
 */
const boot = async (path: string, id: number, unix: string): Promise<Shard> => {
  const link = await ShardLink.open({
    /**
     * This shard
     */
    id,
    /**
     * Reads the member list
     */
    discovery: new FileDiscovery({ path }),
    /**
     * Where the others reach it
     */
    address: { unix },
    /**
     * Shared by every shard
     */
    secret: 'lobby',
    /**
     * Quick to notice a join
     */
    refresh: 50,
    /**
     * Keeps the noise down
     */
    logger: new Notes(),
  })
  const lobby = new Lobby(link)
  const port = Harbour.free()
  const server = await new ServerBootstrap()
    .childHandler((channel: Channel): void => {
      lobby.setup(channel)
    })
    .bind({
      /**
       * This machine only
       */
      hostname: '127.0.0.1',
      /**
       * A free port
       */
      port,
    })
  const shard: Shard = { lobby, port, server }
  running.push(shard)
  return shard
}

/**
 * Whether every shard agrees who serves each hall
 * @param shards every shard
 * @param halls the halls
 */
const agreed = (shards: readonly Shard[], halls: readonly string[]): boolean =>
  halls.every((hall: string): boolean => {
    const owners = shards.map((shard: Shard): number | null =>
      shard.lobby.mesh.ownerOf(hall),
    )
    const serving = shards.filter((shard: Shard): boolean =>
      shard.lobby.mesh.owns(hall),
    )
    return serving.length === 1 && new Set<number | null>(owners).size === 1
  })

/**
 * Waits for a condition
 * @param done when to stop
 */
const until = async (done: () => boolean): Promise<void> => {
  for (let attempt = 0; attempt < 600 && !done(); attempt++) {
    await Bun.sleep(10)
  }
}

describe('ScopeCarrier', (): void => {
  test('moves halls to a shard that joins with everyone still connected and nothing said twice', async (): Promise<void> => {
    const base = mkdtempSync(join(tmpdir(), 'netify-lobby-'))
    folders.push(base)
    const path = join(base, 'shards.json')
    const sockets = [0, 1, 2].map((id: number): string =>
      join(base, `${String(id)}.sock`),
    )
    await list(path, sockets.slice(0, 2))
    const first = [
      await boot(path, 0, sockets[0] ?? ''),
      await boot(path, 1, sockets[1] ?? ''),
    ]
    const halls = Array.from(
      { length: 24 },
      (_: unknown, index: number): string => `h${String(index)}`,
    )
    await until((): boolean => agreed(first, halls))

    const callers = await Promise.all(
      halls.flatMap((hall: string, index: number): Promise<Caller>[] =>
        [0, 1].map(async (side: number): Promise<Caller> => {
          const port = first[side]?.port ?? 0
          return Caller.entered(port, hall, `p${String(index)}x${String(side)}`)
        }),
      ),
    )
    for (const caller of callers) await caller.ask('say hi', 'said')

    const waits = Promise.all(
      callers.map((caller: Caller): Promise<string[]> =>
        caller.ask('wait 400', 'waited'),
      ),
    )
    await list(path, sockets)
    const shards = [...first, await boot(path, 2, sockets[2] ?? '')]
    await until(
      (): boolean =>
        agreed(shards, halls) &&
        halls.some(
          (hall: string): boolean => shards[2]?.lobby.mesh.owns(hall) === true,
        ),
    )
    const replies = await Promise.race([
      waits.then((): string => 'replied'),
      Bun.sleep(3000).then((): string => 'dropped'),
    ])
    const moved = halls.filter(
      (hall: string): boolean => shards[2]?.lobby.mesh.owns(hall) === true,
    )
    for (const caller of callers) caller.rest()
    for (const caller of callers) caller.raw('say again\n')
    const heard = await Promise.all(
      callers.map(async (caller: Caller): Promise<string> =>
        [(await caller.next('said'))[1], (await caller.next('said'))[1]]
          .sort()
          .join(' '),
      ),
    )
    const gone = await Promise.race([
      Promise.any(
        callers.map((caller: Caller): Promise<string> =>
          caller.gone.then((): string => 'gone'),
        ),
      ),
      Bun.sleep(50).then((): string => 'connected'),
    ])
    expect<boolean>(agreed(shards, halls)).toBe(true)
    expect<number>(moved.length).toBeGreaterThan(0)
    expect<string[]>(heard).toEqual(callers.map((): string => '3 4'))
    expect<string>(gone).toBe('connected')
    expect<string>(replies).toBe('replied')
  })
})
