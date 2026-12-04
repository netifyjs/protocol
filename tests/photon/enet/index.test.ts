import { afterEach, describe, expect, test } from 'bun:test'
import { crc32 } from 'node:zlib'

import type { udp } from 'bun'

import {
  type Channel,
  DatagramBootstrap,
  type DatagramChannel,
  type DatagramPacket,
  DuplexHandlerAdapter,
  type HandlerContext,
  InboundHandlerAdapter,
} from '@netifyjs/netify'

import {
  Command,
  CommandType,
  DisconnectReason,
  EnetClient,
  type EnetClosure,
  EnetDatagram,
  EnetGateway,
  type EnetOptions,
  EnetPeer,
  EnetServer,
} from '../../../src/photon/enet/index.ts'
import { Delivery, Frame } from '../../../src/photon/frame/index.ts'
import type { DatagramSeal } from '../../../src/photon/seal/index.ts'

/**
 * Collects what one side of a connection sees
 * @class
 */
class Inbox extends InboundHandlerAdapter<Frame> {
  /**
   * Connections that opened
   */
  public readonly channels: Channel[]

  /**
   * Messages that arrived
   */
  public readonly frames: Frame[]

  /**
   * How connections ended
   */
  public readonly closures: (EnetClosure | null)[]

  /**
   * Whether messages are sent straight back
   */
  private readonly echo: boolean

  /**
   * @param echo whether messages are sent straight back
   */
  public constructor(echo: boolean) {
    super()

    this.channels = []
    this.frames = []
    this.closures = []
    this.echo = echo
  }

  /**
   * Notes a connection that opened
   * @param context the connection
   */
  public override channelActive(context: HandlerContext): void {
    this.channels.push(context.channel)
  }

  /**
   * Notes a message
   * @param context the connection
   * @param frame what arrived
   */
  public override channelRead(context: HandlerContext, frame: Frame): void {
    this.frames.push(frame)
    if (this.echo) context.channel.writeAndFlushSync(frame)
  }

  /**
   * Notes how a connection ended
   * @param context the connection
   */
  public override channelInactive(context: HandlerContext): void {
    this.closures.push(EnetPeer.of(context.channel)?.closure ?? null)
  }
}

/**
 * Loses datagrams on purpose
 * @class
 */
class Leak extends DuplexHandlerAdapter {
  /**
   * How many outgoing datagrams left
   */
  public sent: number

  /**
   * Flags bytes of the datagrams that arrived
   */
  public readonly flags: number[]

  /**
   * Whether every incoming datagram is lost
   */
  public deaf: boolean

  /**
   * Which outgoing datagrams are lost, counting from 1
   */
  private readonly lost: ReadonlySet<number>

  /**
   * @param lost which outgoing datagrams are lost, counting from 1
   */
  public constructor(lost: readonly number[]) {
    super()

    this.sent = 0
    this.flags = []
    this.deaf = false
    this.lost = new Set<number>(lost)
  }

  /**
   * Passes a datagram up unless the socket is deaf
   * @param context the socket
   * @param packet what arrived
   */
  public override channelRead(
    context: HandlerContext,
    packet: DatagramPacket,
  ): void | Promise<void> {
    if (this.deaf) return

    this.flags.push(packet.content.getUint8(2))
    return context.fireChannelRead(packet)
  }

  /**
   * Passes a datagram down unless its turn to be lost has come
   * @param context the socket
   * @param packet what's being sent
   */
  public override write(
    context: HandlerContext,
    packet: unknown,
  ): Promise<void> {
    this.sent += 1
    if (this.lost.has(this.sent)) return Promise.resolve()

    return context.write(packet)
  }
}

/**
 * A stand-in cipher that flips every bit
 * @class
 */
class Flip implements DatagramSeal {
  /**
   * Flips the block
   * @param header the seven clear bytes
   * @param block command count, sent time and commands
   */
  public seal(header: Uint8Array, block: Uint8Array): Uint8Array {
    return block.map((byte: number): number => byte ^ 0xff)
  }

  /**
   * Flips the block back
   * @param datagram everything that arrived
   */
  public open(datagram: Uint8Array): Uint8Array | null {
    return datagram.subarray(7).map((byte: number): number => byte ^ 0xff)
  }
}

/**
 * Encrypts a server connection at its first message
 * @class
 */
class Lock extends InboundHandlerAdapter<Frame> {
  /**
   * Switches to encrypted datagrams on the first message
   * @param context the connection
   * @param frame what arrived
   */
  public override channelRead(
    context: HandlerContext,
    frame: Frame,
  ): void | Promise<void> {
    const peer = EnetPeer.of(context.channel)
    if (peer?.encrypted === false) {
      peer.encrypt({
        /**
         * Flips every bit
         */
        seal: new Flip(),
        /**
         * One offset per channel
         */
        offsets: secret,
      })
    }

    return context.fireChannelRead(frame)
  }
}

/**
 * Speaks to a server with hand-built datagrams from one address
 * @class
 */
class Exchange {
  /**
   * The socket every datagram leaves from
   */
  private readonly socket: udp.Socket<'uint8array'>

  /**
   * Where the server listens
   */
  private readonly port: number

  /**
   * Datagrams the server sent back
   */
  private readonly replies: readonly EnetDatagram[]

  /**
   * @param socket the socket every datagram leaves from
   * @param port where the server listens
   * @param replies datagrams the server sent back
   */
  public constructor(
    socket: udp.Socket<'uint8array'>,
    port: number,
    replies: readonly EnetDatagram[],
  ) {
    this.socket = socket
    this.port = port
    this.replies = replies
  }

  /**
   * Sends a connect and nothing more
   * @param challenge the connection token
   */
  public open(challenge: number): void {
    const body = new Uint8Array(32)
    body[3] = 200
    body[2] = 4
    body[11] = 2

    this.send(-1, challenge, [
      Command.of(CommandType.CONNECT, 255, 1, 4, 1, [], body),
    ])
  }

  /**
   * Connects and acks the verify connect, giving the peer id
   * @param challenge the connection token
   */
  public async connect(challenge: number): Promise<number> {
    this.open(challenge)
    await until((): boolean => this.verify(challenge) !== null)

    const verify = this.verify(challenge)
    const id = Buffer.from(verify?.payload ?? [0, 0]).readInt16BE(0)
    this.ack(id, challenge)

    return id
  }

  /**
   * Acks the verify connect of a connection
   * @param id peer id in the header
   * @param challenge the connection token
   */
  public ack(id: number, challenge: number): void {
    const verify = this.verify(challenge)
    if (verify === null) throw new Error('Verify connect is missing')

    this.send(id, challenge, [Command.ack(verify, 0, 4)])
  }

  /**
   * Sends a one byte reliable message on channel 0
   * @param id peer id the server gave
   * @param challenge the connection token
   * @param sequence its reliable sequence number
   * @param value the byte
   */
  public say(
    id: number,
    challenge: number,
    sequence: number,
    value: number,
  ): void {
    this.send(id, challenge, [
      Command.of(
        CommandType.RELIABLE,
        0,
        1,
        4,
        sequence,
        [],
        Uint8Array.of(value),
      ),
    ])
  }

  /**
   * The verify connect a connection was sent, or null
   * @param challenge the connection token
   */
  public verify(challenge: number): Command | null {
    return (
      this.commands(challenge).find(
        (command: Command): boolean => command.type === CommandType.VERIFY,
      ) ?? null
    )
  }

  /**
   * Whether the server echoed a byte on a connection
   * @param challenge the connection token
   * @param value the byte
   */
  public heard(challenge: number, value: number): boolean {
    return this.commands(challenge).some(
      (command: Command): boolean =>
        command.type === CommandType.RELIABLE && command.payload[0] === value,
    )
  }

  /**
   * Every command the server sent on a connection
   * @param challenge the connection token
   */
  private commands(challenge: number): Command[] {
    return this.replies
      .filter(
        (datagram: EnetDatagram): boolean => datagram.challenge === challenge,
      )
      .flatMap((datagram: EnetDatagram): Command[] => datagram.commands())
  }

  /**
   * Sends one plain datagram
   * @param id peer id in the header
   * @param challenge the connection token
   * @param commands what it carries
   */
  private send(
    id: number,
    challenge: number,
    commands: readonly Command[],
  ): void {
    this.socket.send(
      EnetDatagram.plain(id, challenge, 0, commands, false),
      this.port,
      '127.0.0.1',
    )
  }
}

/**
 * Timing that keeps the tests quick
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
 * Bytes the sequence number offsets come from
 */
const secret: Uint8Array = Uint8Array.of(200, 7, 99)

/**
 * Things to shut down after each test
 */
const cleanup: (() => Promise<void> | void)[] = []

/**
 * Waits for something to become true
 * @param done whether it has
 */
async function until(done: () => boolean): Promise<void> {
  const deadline = performance.now() + 3000

  while (!done()) {
    if (performance.now() > deadline) throw new Error('Timed out waiting')
    await Bun.sleep(2)
  }
}

/**
 * A payload whose bytes depend on where they are
 * @param size how many bytes
 * @param seed what the pattern starts from
 */
function pattern(size: number, seed: number): Uint8Array {
  return Uint8Array.from(
    { length: size },
    (_: unknown, index: number): number => (index * 31 + seed) & 0xff,
  )
}

/**
 * A server that sends every message straight back
 * @param inbox collects what the server sees
 * @param options how the server behaves
 */
async function serve(
  inbox: Inbox,
  options: EnetOptions = quick,
): Promise<EnetServer> {
  const server = await EnetServer.bind({
    ...options,
    /**
     * Loopback only
     */
    hostname: '127.0.0.1',
    /**
     * Any free port
     */
    port: 0,
    /**
     * Collects and echoes
     */
    setup: (channel: Channel): void => {
      channel.pipeline.addLast<Inbox>('inbox', inbox)
    },
  })
  cleanup.push((): Promise<void> => server.shutdown())

  return server
}

/**
 * A client of a local server
 * @param port where the server listens
 * @param inbox collects what the client sees
 * @param options how the client behaves
 * @param crc whether datagrams get a checksum
 */
async function dial(
  port: number,
  inbox: Inbox,
  options: EnetOptions = quick,
  crc = false,
): Promise<EnetClient> {
  const client = await EnetClient.connect({
    ...options,
    /**
     * Loopback
     */
    hostname: '127.0.0.1',
    /**
     * Where the server listens
     */
    port,
    /**
     * Whether datagrams get a checksum
     */
    crc,
    /**
     * Collects what arrives
     */
    setup: (channel: Channel): void => {
      channel.pipeline.addLast<Inbox>('inbox', inbox)
    },
  })
  cleanup.push((): void => {
    client.peer.disconnect()
  })

  return client
}

afterEach(async (): Promise<void> => {
  for (const step of cleanup.splice(0).reverse()) {
    await step()
  }
})

describe('Photon reliable UDP', (): void => {
  test('connects with checksums and carries every delivery mode', async (): Promise<void> => {
    const served = new Inbox(true)
    const seen = new Inbox(false)
    const server = await serve(served)
    const client = await dial(server.port, seen, quick, true)
    const large = pattern(100_000, 1)
    const loose = pattern(5000, 2)

    client.channel.writeSync(Frame.reliable(Uint8Array.of(0xf3, 0)))
    client.channel.writeSync(Frame.reliable(large, 1))
    client.channel.writeSync(Frame.reliable(Uint8Array.of(3), 1))
    client.channel.writeSync(Frame.of(Uint8Array.of(4), Delivery.UNRELIABLE, 1))
    client.channel.writeSync(Frame.of(Uint8Array.of(5), Delivery.UNSEQUENCED))
    client.channel.writeSync(Frame.of(loose, Delivery.RELIABLE_UNSEQUENCED))
    client.peer.synchronise()
    await until(
      (): boolean =>
        seen.frames.length === 6 && client.peer.serverTime !== null,
    )

    const stray = await client.channel
      .write(Frame.reliable(Uint8Array.of(1), 2))
      .catch((error: unknown): unknown => error)
    const accepted = served.channels[0]
    const peer = accepted === undefined ? null : EnetPeer.of(accepted)
    const ordered = seen.frames.filter(
      (frame: Frame): boolean => frame.channel === 1,
    )
    const rest = seen.frames.filter(
      (frame: Frame): boolean => frame.channel === 0,
    )
    expect<unknown[]>([
      server.gateway.size,
      peer?.id === client.peer.id,
      peer?.challenge === client.peer.challenge,
      peer?.channels,
      peer?.mtu,
      ordered.map((frame: Frame): number => frame.delivery),
      Buffer.from(ordered[0]?.payload ?? []).equals(Buffer.from(large)),
      ordered.slice(1).map((frame: Frame): number[] => [...frame.payload]),
      rest.map((frame: Frame): number => frame.delivery).sort(),
      rest.some((frame: Frame): boolean =>
        Buffer.from(frame.payload).equals(Buffer.from(loose)),
      ),
      Math.abs((client.peer.serverTime ?? 0) - (Date.now() | 0)) < 1000,
      stray instanceof Error && stray.message,
    ]).toEqual([
      1,
      true,
      true,
      2,
      1200,
      [Delivery.RELIABLE, Delivery.RELIABLE, Delivery.UNRELIABLE],
      true,
      [[3], [4]],
      [Delivery.RELIABLE, Delivery.UNSEQUENCED, Delivery.RELIABLE_UNSEQUENCED],
      true,
      true,
      'Channel is out of range',
    ])
  })

  test('answers a region ping and a checked connect, ignoring rubbish', async (): Promise<void> => {
    const server = await serve(new Inbox(true))
    const replies: Buffer[] = []
    const socket = await Bun.udpSocket<'uint8array'>({
      /**
       * Raw bytes
       */
      binaryType: 'uint8array',
      /**
       * Keeps what comes back
       */
      socket: {
        /**
         * Notes a reply
         */
        data: (_: unknown, bytes: Uint8Array): void => {
          replies.push(Buffer.from(bytes))
        },
      },
    })
    const probe = Buffer.alloc(13, 0x7d)
    const connect = Buffer.from(
      'ffffcc010000000512345678000000000' +
        '2ff01040000002c00000001000004b000008000000000030000000000000000' +
        '000013880000000200000002',
      'hex',
    )
    const spoilt = Buffer.from(connect)
    probe[12] = 42
    connect.writeUInt32BE(~crc32(connect) >>> 0, 12)
    spoilt.writeUInt32BE(1, 12)

    socket.send(Uint8Array.of(1, 2, 3), server.port, '127.0.0.1')
    socket.send(pattern(40, 9), server.port, '127.0.0.1')
    socket.send(spoilt, server.port, '127.0.0.1')
    socket.send(probe, server.port, '127.0.0.1')
    await until((): boolean => replies.length === 1)
    socket.send(connect, server.port, '127.0.0.1')
    await until((): boolean => replies.length === 2)
    socket.close()

    const reply = Buffer.from(replies[1] ?? [])
    const sum = reply.readUInt32BE(12)
    reply.writeUInt32BE(0, 12)
    expect<unknown[]>([
      replies[0]?.toString('hex'),
      reply.length,
      reply.toString('hex', 0, 4),
      reply.toString('hex', 8, 12),
      ~crc32(reply) >>> 0 === sum,
      reply.toString('hex', 16, 48),
      reply.toString('hex', 50),
      server.gateway.size,
    ]).toEqual([
      probe.toString('hex'),
      80,
      '0000cc02',
      '12345678',
      true,
      '01ff000000000014000000000000000100000005' + '03ff01000000002c00000001',
      '04b000008000000000030000000000000000000013880000000200000002',
      1,
    ])
  })

  test('resends what lost datagrams carried', async (): Promise<void> => {
    const served = new Inbox(true)
    const seen = new Inbox(false)
    const leak = new Leak([3, 4, 7])
    const gateway = EnetGateway.of({
      ...quick,
      /**
       * Collects and echoes
       */
      setup: (channel: Channel): void => {
        channel.pipeline.addLast<Inbox>('inbox', served)
      },
    })
    const socket = await new DatagramBootstrap()
      .handler((channel: DatagramChannel): void => {
        channel.pipeline
          .addLast<Leak>('leak', leak)
          .addLast<EnetGateway>('enet', gateway)
      })
      .bind({ hostname: '127.0.0.1', port: 0 })
    cleanup.push(async (): Promise<void> => {
      gateway.shutdown()
      await socket.close()
    })
    const client = await dial(socket.localAddress.port, seen)
    const large = pattern(20_000, 3)

    client.channel.writeSync(Frame.reliable(large))
    client.channel.writeSync(Frame.reliable(Uint8Array.of(9)))
    await until((): boolean => seen.frames.length === 2)

    expect<unknown[]>([
      Buffer.from(seen.frames[0]?.payload ?? []).equals(Buffer.from(large)),
      [...(seen.frames[1]?.payload ?? [])],
      leak.sent > 7,
    ]).toEqual([true, [9], true])
  })

  test('keeps a connection through a forged connect and lets a real reconnect in', async (): Promise<void> => {
    const served = new Inbox(true)
    const server = await serve(served)
    const replies: EnetDatagram[] = []
    const socket = await Bun.udpSocket<'uint8array'>({
      /**
       * Raw bytes
       */
      binaryType: 'uint8array',
      /**
       * Keeps what comes back
       */
      socket: {
        /**
         * Notes a reply
         */
        data: (_: unknown, bytes: Uint8Array): void => {
          const reply = EnetDatagram.read(bytes.slice())
          if (reply !== null) replies.push(reply)
        },
      },
    })
    cleanup.push((): void => {
      socket.close()
    })
    const exchange = new Exchange(socket, server.port, replies)

    const first = await exchange.connect(11)
    exchange.say(first, 11, 1, 1)
    await until((): boolean => exchange.heard(11, 1))

    exchange.open(22)
    await until((): boolean => exchange.verify(22) !== null)
    exchange.ack(-1, 22)
    exchange.say(first, 11, 2, 2)
    await until((): boolean => exchange.heard(11, 2))
    const forged = [served.channels.length, served.closures.length]

    const third = await exchange.connect(33)
    exchange.say(third, 33, 1, 3)
    await until(
      (): boolean => exchange.heard(33, 3) && served.closures.length === 1,
    )

    expect<unknown[]>([
      forged,
      served.channels.length,
      served.closures,
      served.frames.map((frame: Frame): number[] => [...frame.payload]),
      server.gateway.size,
      third === first,
    ]).toEqual([
      [1, 0],
      2,
      [{ remote: false, reason: DisconnectReason.LOGIC }],
      [[1], [2], [3]],
      1,
      false,
    ])
  })

  test('says why a connection ended, in both directions', async (): Promise<void> => {
    const served = new Inbox(false)
    const first = new Inbox(false)
    const second = new Inbox(false)
    const server = await serve(served, { ...quick, maxPeers: 1 })
    const leaver = await dial(server.port, first)

    await leaver.disconnect()
    await until((): boolean => served.closures.length === 1)

    const kicked = await dial(server.port, second)
    await until((): boolean => served.channels.length === 2)
    const refused = await EnetClient.connect({
      ...quick,
      /**
       * Loopback
       */
      hostname: '127.0.0.1',
      /**
       * Where the server listens
       */
      port: server.port,
      /**
       * Never runs
       */
      setup: (): void => undefined,
    }).catch((error: unknown): unknown => error)

    served.channels[1]?.writeSync(Frame.reliable(Uint8Array.of(7)))
    await served.channels[1]?.close()
    await until((): boolean => second.closures.length === 1)

    expect<unknown[]>([
      served.closures[0],
      first.closures[0],
      refused instanceof Error && refused.message,
      second.frames.map((frame: Frame): number[] => [...frame.payload]),
      second.closures[0],
      kicked.peer.open,
    ]).toEqual([
      { remote: true, reason: DisconnectReason.CLIENT },
      { remote: false, reason: DisconnectReason.CLIENT },
      'Connection failed',
      [[7]],
      { remote: true, reason: DisconnectReason.LOGIC },
      false,
    ])
    await until((): boolean => server.gateway.size === 0)
  })

  test('gives up on a peer that goes silent', async (): Promise<void> => {
    const served = new Inbox(false)
    const seen = new Inbox(false)
    const leak = new Leak([])
    const hasty: EnetOptions = {
      ...quick,
      /**
       * Pings come early
       */
      pingInterval: 20,
      /**
       * One doubling is enough
       */
      resendLimit: 2,
      /**
       * Silence is short
       */
      minimumTimeout: 50,
      /**
       * Silence is never long
       */
      maximumTimeout: 500,
    }
    const gateway = EnetGateway.of({
      ...hasty,
      /**
       * Collects
       */
      setup: (channel: Channel): void => {
        channel.pipeline.addLast<Inbox>('inbox', served)
      },
    })
    const socket = await new DatagramBootstrap()
      .handler((channel: DatagramChannel): void => {
        channel.pipeline
          .addLast<Leak>('leak', leak)
          .addLast<EnetGateway>('enet', gateway)
      })
      .bind({ hostname: '127.0.0.1', port: 0 })
    cleanup.push((): Promise<void> => socket.close())
    await dial(socket.localAddress.port, seen, hasty)

    leak.deaf = true
    await until(
      (): boolean => served.closures.length === 1 && seen.closures.length === 1,
    )

    expect<unknown[]>([
      served.closures[0],
      seen.closures[0],
      gateway.size,
    ]).toEqual([
      { remote: false, reason: DisconnectReason.TIMEOUT },
      { remote: false, reason: DisconnectReason.TIMEOUT },
      0,
    ])
  })

  test('switches to encrypted datagrams with shifted sequence numbers', async (): Promise<void> => {
    const served = new Inbox(true)
    const seen = new Inbox(false)
    const leak = new Leak([])
    const gateway = EnetGateway.of({
      ...quick,
      /**
       * Encrypts, then collects and echoes
       */
      setup: (channel: Channel): void => {
        channel.pipeline
          .addLast<Lock>('lock', new Lock())
          .addLast<Inbox>('inbox', served)
      },
    })
    const socket = await new DatagramBootstrap()
      .handler((channel: DatagramChannel): void => {
        channel.pipeline
          .addLast<Leak>('leak', leak)
          .addLast<EnetGateway>('enet', gateway)
      })
      .bind({ hostname: '127.0.0.1', port: 0 })
    cleanup.push(async (): Promise<void> => {
      gateway.shutdown()
      await socket.close()
    })
    const client = await dial(socket.localAddress.port, seen)
    const large = pattern(3000, 5)

    client.channel.writeSync(Frame.reliable(Uint8Array.of(0xf3, 0)))
    client.peer.encrypt({
      /**
       * Flips every bit
       */
      seal: new Flip(),
      /**
       * One offset per channel
       */
      offsets: secret,
    })
    await until((): boolean => seen.frames.length === 1)
    client.channel.writeSync(Frame.reliable(large))
    client.channel.writeSync(Frame.reliable(Uint8Array.of(8), 1))
    client.channel.writeSync(
      Frame.of(Uint8Array.of(6), Delivery.RELIABLE_UNSEQUENCED, 1),
    )
    await until((): boolean => seen.frames.length === 4)

    expect<unknown[]>([
      Buffer.from(seen.frames[1]?.payload ?? []).equals(Buffer.from(large)),
      seen.frames
        .slice(2)
        .map((frame: Frame): number[] => [...frame.payload])
        .sort(),
      leak.flags.slice(0, 2),
      leak.flags.at(-1),
    ]).toEqual([true, [[6], [8]], [0, 0], 1])
  })
})
