import {
  AttributeKey,
  Cluster,
  Gateway,
  InboundHandlerAdapter,
  ServerBootstrap,
  ShardLink,
  WorkerGroup,
  type Channel,
  type ChannelHandler,
  type HandlerContext,
} from '@netifyjs/netify'

import {
  type Found,
  Layout,
  Mesh,
  type Portable,
  type Reach,
} from '../../../src/scale/index.ts'
import { LineCodec, LineProtocol } from '../lines/index.ts'

/**
 * Someone standing in a hall
 */
type Guest = {
  /**
   * What they go by
   */
  readonly name: string

  /**
   * Where they stand
   */
  readonly hall: string
}

/**
 * A chat server over text lines, split into halls that each live on one shard
 * @class
 */
class Halls extends InboundHandlerAdapter implements Portable<string> {
  /**
   * What a connection said before it entered a hall
   */
  private static readonly greeting: AttributeKey<string> =
    new AttributeKey<string>('halls:greeting')

  /**
   * Writes the lines
   */
  private readonly protocol: LineProtocol

  /**
   * Keeps the halls on their shards
   */
  private readonly mesh: Mesh<string>

  /**
   * Who's in which hall on this shard
   */
  private readonly guests: Map<Channel, Guest>

  /**
   * @param protocol writes the lines
   * @param link connects the shards
   * @param gateway shares broadcasts, or null
   */
  public constructor(
    protocol: LineProtocol,
    link: ShardLink,
    gateway: Gateway | null,
  ) {
    super()

    this.protocol = protocol
    this.guests = new Map<Channel, Guest>()
    this.mesh = Mesh.of<string>({
      /**
       * Connects the shards
       */
      link,
      /**
       * Keeps this protocol's messages apart
       */
      topic: 'tests:halls',
      /**
       * Says what a moving session needs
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
       * By the hall's number
       * @param hall a name like h2
       */
      placement: (hall: string): number =>
        Number(hall.slice(1)) % link.members.length,
      /**
       * Shares broadcasts if asked to
       */
      gateway,
    })

    this.mesh.courier.answer('who', (name: unknown): string | null => {
      return this.named(name as string)?.hall ?? null
    })
  }

  /**
   * The pipeline every connection gets
   * @param channel a new connection
   */
  public setup(channel: Channel): void {
    channel.pipeline
      .addLast<LineCodec>('lines', this.protocol.codec())
      .addLast<Halls>('halls', this)
  }

  /**
   * Ends every moved session
   */
  public async shutdown(): Promise<void> {
    await this.mesh.shutdown()
  }

  /**
   * The greeting a session takes along
   * @param channel the connection that's moving
   */
  public carry(channel: Channel): string {
    return channel.attributes.get<string>(Halls.greeting) ?? ''
  }

  /**
   * Gives a moved session its greeting
   * @param channel the connection on this shard
   * @param greeting what it said before it moved
   */
  public adopt(channel: Channel, greeting: string): void {
    channel.attributes.set<string>(Halls.greeting, greeting)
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
   * A line as bytes every session can share, or null
   * @param packet what's being broadcast
   */
  public encode(packet: unknown): Uint8Array | null {
    return this.protocol.encode(packet)
  }

  /**
   * Runs one line from a client
   * @param context the connection
   * @param message a decoded line
   */
  public override channelRead(
    context: HandlerContext,
    message: unknown,
  ): void | Promise<void> {
    if (typeof message !== 'string') {
      context.fireChannelRead(message)
      return
    }

    const channel = context.channel
    const [command = '', first = '', second = ''] = message.split(' ')
    const guest = this.guests.get(channel)

    if (command === 'front') {
      channel.writeAndFlush(`front ${String(this.mesh.link.id)}`)
    } else if (command === 'hello') {
      channel.attributes.set<string>(Halls.greeting, first)
    } else if (command === 'enter') {
      return this.entering(channel, first, second, message)
    } else if (command === 'find') {
      return this.find(channel, first)
    } else if (command === 'stall') {
      Bun.sleepSync(Number(first))
      channel.writeAndFlush('stalled')
    } else if (guest !== undefined) {
      this.serve(channel, guest, command, first)
    }
  }

  /**
   * Takes a guest out of their hall
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): void {
    this.guests.delete(context.channel)

    context.fireChannelInactive()
  }

  /**
   * Holds the connection's later lines back while it enters a hall
   * @param channel the connection
   * @param hall which hall
   * @param name who to be there
   * @param line what the client sent
   */
  private async entering(
    channel: Channel,
    hall: string,
    name: string,
    line: string,
  ): Promise<void> {
    channel.pauseReads()
    try {
      await this.enter(channel, hall, name, line)
    } finally {
      channel.resumeReads()
    }
  }

  /**
   * Puts a connection in a hall, on the shard the hall lives on
   * @param channel the connection
   * @param hall which hall
   * @param name who to be there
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

    this.guests.set(channel, { name, hall })
    this.mesh.fanout.join(channel, hall)
    channel.writeAndFlush(
      `entered ${hall} ${String(this.mesh.link.id)} ${this.carry(channel)}`,
    )
  }

  /**
   * Runs a line from someone in a hall
   * @param channel the connection
   * @param guest who sent it
   * @param command first word
   * @param word second word
   */
  private serve(
    channel: Channel,
    guest: Guest,
    command: string,
    word: string,
  ): void {
    const fanout = this.mesh.fanout
    const hall = this.inside(guest.hall)

    if (command === 'say') {
      fanout.spread(hall, `said ${guest.name} ${word}`)
    } else if (command === 'burst') {
      this.burst(hall, Number(word))
    } else if (command === 'alone') {
      fanout.separate(channel)
      channel.writeAndFlush('alone')
    } else if (command === 'shared') {
      channel.writeAndFlush(`shared ${String(fanout.sharing(guest.hall))}`)
    } else if (command === 'pid') {
      channel.writeAndFlush(`pid ${String(process.pid)}`)
    } else if (command === 'count') {
      channel.writeAndFlush(`count ${String(hall.length)}`)
    } else if (command === 'flood') {
      void this.flood(channel, Number(word))
    } else if (command === 'bye') {
      void channel.close()
    }
  }

  /**
   * Sends one guest numbered lines a batch at a time
   * @param channel who gets them
   * @param lines how many
   */
  private async flood(channel: Channel, lines: number): Promise<void> {
    for (let line = 0; line < lines; line++) {
      channel.writeAndFlush(`drop ${String(line)} ${'x'.repeat(1000)}`)
      if (line % 500 === 499) await Bun.sleep(1)
    }

    channel.writeAndFlush('flooded')
  }

  /**
   * Sends numbered lines, every other one to each guest alone
   * @param hall who gets them
   * @param lines how many
   */
  private burst(hall: readonly Channel[], lines: number): void {
    for (let line = 0; line < lines; line++) {
      if (line % 2 === 0) {
        this.mesh.fanout.spread(hall, `line ${String(line)}`)
        continue
      }

      for (const channel of hall) channel.writeAndFlush(`line ${String(line)}`)
    }
  }

  /**
   * Says which shard and hall a name is in, wherever that is
   * @param channel who's asking
   * @param name who to look for
   */
  private async find(channel: Channel, name: string): Promise<void> {
    const here = this.named(name)
    const found: Found<string> | null =
      here === undefined
        ? await this.mesh.courier.seek<string>('who', name)
        : { shard: this.mesh.link.id, value: here.hall }

    channel.writeAndFlush(
      found === null
        ? 'found nobody'
        : `found ${found.value} ${String(found.shard)}`,
    )
  }

  /**
   * The guest with a name on this shard, if any
   * @param name who to look for
   */
  private named(name: string): Guest | undefined {
    return [...this.guests.values()].find(
      (guest: Guest): boolean => guest.name === name,
    )
  }

  /**
   * Everyone in a hall
   * @param hall which hall
   */
  private inside(hall: string): Channel[] {
    return [...this.guests]
      .filter(([, guest]: [Channel, Guest]): boolean => guest.hall === hall)
      .map(([channel]: [Channel, Guest]): Channel => channel)
  }
}

const link = await ShardLink.open({
  /**
   * Bytes a shard may be owed before messages to it are dropped
   */
  maxBacklog: Number(Bun.env['BACKLOG'] ?? 16 * 1024 * 1024),
})
Layout.check(link)

const gateway = Bun.env['GATEWAY'] === '1' ? new Gateway(link) : null
const halls = new Halls(new LineProtocol(), link, gateway)

const server = await new ServerBootstrap()
  .options({
    /**
     * Every worker takes connections
     */
    reusePort: true,
  })
  .childHandler((channel: Channel): void => {
    halls.setup(channel)
  })
  .bind({
    /**
     * This machine only
     */
    hostname: '127.0.0.1',
    /**
     * Shared by every worker
     */
    port: Number(Bun.env['PORT']),
  })

/**
 * Lets clients go and frees everything
 */
const stop = async (): Promise<void> => {
  const closing = server.shutdownGracefully(2000)

  await halls.shutdown()
  await closing
  gateway?.close()
  await link.close()
}

if (Bun.isMainThread) Cluster.onStop(stop)
else WorkerGroup.onStop(stop)

Cluster.ready()
