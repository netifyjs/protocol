import { describe, expect, test } from 'bun:test'
import {
  AttributeKey,
  ByteBuf,
  Channel,
  InboundHandlerAdapter,
  type HandlerContext,
  type Transport,
} from '@netifyjs/netify'

import {
  type BinaryCodec,
  BinaryProtocol,
  Field,
  Opened,
  Packet,
  PacketDispatcher,
  Session,
  keyed,
  on,
  when,
  type MiddlewareContext,
} from '../../../src/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'

/**
 * A packet with nothing in it
 * @class
 */
class Ping {
  /**
   * When it was made
   */
  public readonly at: number = Date.now()
}

/**
 * Handles pings
 * @class
 */
class First {
  /**
   * When the newest ping was made
   */
  public last = 0

  /**
   * Takes a ping
   * @param session the connection
   * @param packet the ping
   */
  @on<Ping>(Ping)
  public ping(session: Session, packet: Ping): void {
    this.last = packet.at
  }
}

/**
 * Also handles pings
 * @class
 */
class Second extends First {}

/**
 * Overrides the ping handler without decorating it again
 * @class
 */
class Louder extends First {
  /**
   * Counts the ping twice
   * @param session the connection
   * @param packet the ping
   */
  public override ping(session: Session, packet: Ping): void {
    super.ping(session, packet)
    this.last += 1
  }
}

/**
 * A packet carrying a number
 * @class
 */
class Step {
  /**
   * Its place in the run
   */
  public readonly value: number

  /**
   * @param value its place in the run
   */
  public constructor(value: number) {
    this.value = value
  }
}

/**
 * Takes its time over some steps
 * @class
 */
class Slow {
  /**
   * Steps in the order they finished
   */
  public readonly done: number[]

  /**
   * Starts with nothing done
   */
  public constructor() {
    this.done = []
  }

  /**
   * Waits on odd steps and fails on step 9
   * @param session the connection
   * @param packet the step
   */
  @on<Step>(Step)
  public async step(session: Session, packet: Step): Promise<void> {
    if (packet.value % 2 === 1) await Bun.sleep(2)
    if (packet.value === 9) throw new Error('Step failed')

    this.done.push(packet.value)
  }
}

/**
 * Keeps the errors that reach it
 * @class
 */
class Catcher extends InboundHandlerAdapter {
  /**
   * Error messages so far
   */
  public readonly errors: string[]

  /**
   * Starts with none
   */
  public constructor() {
    super()

    this.errors = []
  }

  /**
   * Notes the error
   * @param context not used
   * @param error what went wrong
   */
  public override exceptionCaught(
    context: HandlerContext,
    error: unknown,
  ): void {
    this.errors.push(error instanceof Error ? error.message : String(error))
  }
}

/**
 * A socket that takes everything and can pause
 * @class
 */
class QuietTransport implements Transport {
  /**
   * Made up peer address
   */
  public readonly remoteAddress: string = '127.0.0.1'

  /**
   * Made up peer port
   */
  public readonly remotePort: number = 1

  /**
   * Takes it all
   * @param bytes what was written
   */
  public write(bytes: Uint8Array): number {
    return bytes.length
  }

  /**
   * Nothing to end
   */
  public end(): void {
    return
  }

  /**
   * Can stop reads
   */
  public pause(): boolean {
    return true
  }

  /**
   * Nothing to resume
   */
  public resume(): void {
    return
  }
}

/**
 * Something a handler upstream raises
 * @class
 */
class Wave {
  /**
   * Who waved
   */
  public readonly from: string = 'ada'
}

/**
 * Has its routes the wrong way round
 * @class
 */
class Mixed {
  /**
   * Whatever reached a method
   */
  public readonly heard: unknown[]

  /**
   * Starts with nothing heard
   */
  public constructor() {
    this.heard = []
  }

  /**
   * Meant for the wave event
   * @param session the connection
   * @param packet the wave
   */
  @on<Wave>(Wave)
  public wave(session: Session, packet: Wave): void {
    this.heard.push(packet)
  }

  /**
   * Meant for the step packet
   * @param session the connection
   * @param packet the step
   */
  @when<Step>(Step)
  public step(session: Session, packet: Step): void {
    this.heard.push(packet)
  }
}

/**
 * Channel on a quiet socket with logs kept out of the output
 */
const quietChannel = (): Channel =>
  new Channel(new QuietTransport(), {
    /**
     * Keeps logs out of the test output
     */
    logger: new Notes(),
  })

describe('PacketDispatcher', (): void => {
  test('takes inherited handlers and refuses two for one packet', (): void => {
    const dispatcher = PacketDispatcher.of<unknown>().add<Second>(new Second())

    expect<() => PacketDispatcher>((): PacketDispatcher =>
      dispatcher.add<First>(new First()),
    ).toThrow('Packet is already handled')
  })

  test('refuses events routed with on and packets routed with when', (): void => {
    expect<() => unknown>((): unknown => on<Opened>(Opened)).toThrow(
      'Event is routed with on',
    )

    const mixed = new Mixed()
    const catcher = new Catcher()
    const channel = quietChannel()
    channel.pipeline
      .addLast<PacketDispatcher>(
        'dispatcher',
        PacketDispatcher.of<unknown>().add<Mixed>(mixed),
      )
      .addLast<Catcher>('catcher', catcher)
    channel.activate()

    channel.pipeline.fireUserEventTriggered(new Wave())
    channel.pipeline.fireChannelRead(new Step(1))

    expect<string[]>(catcher.errors).toEqual([
      'Event is routed with on',
      'Packet is routed with when',
    ])
    expect<unknown[]>(mixed.heard).toEqual([])
  })

  test('calls an override of a decorated method', (): void => {
    const handler = new Louder()
    const channel = quietChannel()
    channel.pipeline.addLast<PacketDispatcher>(
      'dispatcher',
      PacketDispatcher.of<unknown>().add<Louder>(handler),
    )
    channel.activate()

    const ping = new Ping()
    channel.pipeline.fireChannelRead(ping)

    expect<number>(handler.last).toBe(ping.at + 1)
  })

  test('holds later packets behind an async handler and reports its failure', async (): Promise<void> => {
    const slow = new Slow()
    const catcher = new Catcher()
    const channel = quietChannel()
    channel.pipeline
      .addLast<PacketDispatcher>(
        'dispatcher',
        PacketDispatcher.of<unknown>().add<Slow>(slow),
      )
      .addLast<Catcher>('catcher', catcher)
    channel.activate()

    for (const value of [1, 2, 3, 9, 4]) channel.receive(new Step(value), 1)
    while (slow.done.length < 4) await Bun.sleep(1)

    expect<number[]>(slow.done).toEqual([1, 2, 3, 4])
    expect<string[]>(catcher.errors).toEqual(['Step failed'])
  })

  test('keeps keyed routes active after plain routes are added', (): void => {
    /**
     * Keyed message carrying a command name
     * @class
     */
    class Command {
      /**
       * Route key for the dispatcher
       */
      public readonly route: string

      /**
       * @param route command kind
       */
      public constructor(route: string) {
        this.route = route
      }
    }

    /**
     * Registers a keyed handler ahead of a plain handler
     * @class
     */
    class Combined {
      /**
       * Calls seen in order
       */
      public readonly seen: string[]

      /**
       * Starts empty
       */
      public constructor() {
        this.seen = []
      }

      /**
       * Handles a keyed command
       * @param session the connection
       * @param packet the command
       */
      @keyed<Command>(Command, 'jump')
      public jump(session: Session, packet: Command): void {
        if (session.channel.isActive) this.seen.push(packet.route)
      }

      /**
       * Handles a plain packet
       * @param session the connection
       * @param packet the step
       */
      @on<Step>(Step)
      public step(session: Session, packet: Step): void {
        if (session.channel.isActive) this.seen.push(String(packet.value))
      }
    }

    const combined = new Combined()
    const channel = quietChannel()
    channel.pipeline.addLast<PacketDispatcher>(
      'dispatcher',
      PacketDispatcher.of<unknown>().add<Combined>(combined),
    )
    channel.activate()

    channel.pipeline.fireChannelRead(new Command('jump'))
    channel.pipeline.fireChannelRead(new Step(5))

    expect<string[]>(combined.seen).toEqual(['jump', '5'])
  })

  test('chains sync and async middleware around matched routes with backpressure', async (): Promise<void> => {
    const trace: string[] = []
    const slow = new Slow()
    const catcher = new Catcher()
    const dispatcher = PacketDispatcher.of<unknown>()
      .add<Slow>(slow)
      .use(
        (
          context: MiddlewareContext<unknown>,
          next: () => void | Promise<void>,
        ): void | Promise<void> => {
          const step = context.packet as Step
          trace.push(`m1:before:${context.route}:${String(step.value)}`)
          if (step.value === 0) {
            trace.push('m1:skip')
            return
          }

          const result = next()
          if (result instanceof Promise) {
            return result.then((): void => {
              trace.push(`m1:after:${String(step.value)}`)
            })
          }

          trace.push(`m1:after:${String(step.value)}`)
          return
        },
      )
      .use(
        async (
          context: MiddlewareContext<unknown>,
          next: () => void | Promise<void>,
        ): Promise<void> => {
          const step = context.packet as Step
          trace.push(`m2:before:${String(step.value)}`)
          await Bun.sleep(2)
          await next()
          trace.push(`m2:after:${String(step.value)}`)
        },
      )

    const channel = quietChannel()
    channel.pipeline
      .addLast<PacketDispatcher>('dispatcher', dispatcher)
      .addLast<Catcher>('catcher', catcher)
    channel.activate()

    channel.receive(new Step(0), 1)
    channel.receive(new Step(1), 1)
    channel.receive(new Step(2), 1)
    while (slow.done.length < 2) await Bun.sleep(1)
    await Bun.sleep(2)

    expect<number[]>(slow.done).toEqual([1, 2])
    expect<string[]>(trace).toEqual([
      'm1:before:Slow.step:0',
      'm1:skip',
      'm1:before:Slow.step:1',
      'm2:before:1',
      'm2:after:1',
      'm1:after:1',
      'm1:before:Slow.step:2',
      'm2:before:2',
      'm2:after:2',
      'm1:after:2',
    ])
    expect<string[]>(catcher.errors).toEqual([])
  })

  test('stores per-session attributes lazily and batches sendMany into one flush', async (): Promise<void> => {
    /**
     * Small test packet carrying a number
     * @class
     */
    class Tick extends Packet.of({ value: Field.uint16() }) {}

    /**
     * Transport counting each flush write call
     * @class
     */
    class CountingTransport implements Transport {
      /**
       * Made up peer address
       */
      public readonly remoteAddress: string = '127.0.0.1'

      /**
       * Made up peer port
       */
      public readonly remotePort: number = 1

      /**
       * Chunks passed to transport.write
       */
      public readonly writes: Uint8Array[]

      /**
       * Starts empty
       */
      public constructor() {
        this.writes = []
      }

      /**
       * Records every written slice
       * @param bytes outbound chunk
       */
      public write(bytes: Uint8Array): number {
        this.writes.push(bytes.slice())
        return bytes.length
      }

      /**
       * Nothing to end
       */
      public end(): void {
        return
      }

      /**
       * Can pause reads
       */
      public pause(): boolean {
        return true
      }

      /**
       * Nothing to resume
       */
      public resume(): void {
        return
      }
    }

    const protocol = BinaryProtocol.of({
      /**
       * Two-byte frame length
       */
      length: 2,
      /**
       * One-byte opcode
       */
      opcode: 1,
    }).add<Tick>(1, Tick)
    const transport = new CountingTransport()
    const channel = new Channel(transport, {
      /**
       * Keeps logs out of test output
       */
      logger: new Notes(),
    })
    channel.pipeline.addLast<BinaryCodec>('codec', protocol.codec())
    channel.activate()

    const session = Session.of<unknown>(channel)
    const tokenKey = new AttributeKey<string>('token')
    expect<string | null>(session.attributes.get<string>(tokenKey)).toBeNull()
    session.attributes.set<string>(tokenKey, 'abc')
    expect<string | null>(session.attributes.get<string>(tokenKey)).toBe('abc')
    expect<boolean>(channel.attributes.has<string>(tokenKey)).toBe(false)

    session.sendMany([])
    await channel.flushed()
    expect<number>(transport.writes.length).toBe(0)

    session.sendMany([Tick.of({ value: 10 })])
    await channel.flushed()
    expect<number>(transport.writes.length).toBe(1)

    session.sendMany([
      Tick.of({ value: 20 }),
      Tick.of({ value: 30 }),
      Tick.of({ value: 40 }),
    ])
    await channel.flushed()
    expect<number>(transport.writes.length).toBe(2)

    const batch = transport.writes[1]
    if (batch === undefined) throw new Error('Batch write is missing')

    const buffer = ByteBuf.wrap(batch)
    const decoded: number[] = []
    while (buffer.readableBytes > 0) {
      const next = protocol.decode(buffer) as Tick | null
      if (next === null) break

      decoded.push(next.value)
    }

    expect<number[]>(decoded).toEqual([20, 30, 40])
    expect<number[]>(session.internals.meters).toEqual([])
    session.internals.meters.push(42)
    expect<number[]>(session.internals.meters).toEqual([42])
  })

  test.each<[number]>([[1], [2], [3], [4]])(
    'keeps each packet its own context past the end of %i layers',
    async (count: number): Promise<void> => {
      const contexts: MiddlewareContext<unknown>[] = []
      const dispatcher = PacketDispatcher.of<unknown>().add<First>(new First())
      for (let index = 0; index < count; index++) {
        dispatcher.use(
          (
            context: MiddlewareContext<unknown>,
            next: () => void | Promise<void>,
          ): void | Promise<void> => {
            if (index === 0) contexts.push(context)
            return next()
          },
        )
      }

      const packets = [new Ping(), new Ping()]
      const sessions = packets.map((packet: Ping): Session => {
        const channel = quietChannel()
        channel.pipeline.addLast<PacketDispatcher>('dispatcher', dispatcher)
        channel.activate()
        channel.receive(packet, 1)
        return Session.of<unknown>(channel)
      })
      await Bun.sleep(0)

      expect<number>(contexts.length).toBe(2)
      for (const [index, context] of contexts.entries()) {
        expect<boolean>(context.session === sessions[index]).toBe(true)
        expect<boolean>(context.packet === packets[index]).toBe(true)
        expect<string>(context.route).toBe('First.ping')
      }
    },
  )

  test('runs pre-composed 1, 2 and 3 middleware layers and blocks repeated next calls', (): void => {
    const order: string[] = []
    const makeLayer =
      (name: string) =>
      (
        context: MiddlewareContext<unknown>,
        next: () => void | Promise<void>,
      ): void | Promise<void> => {
        order.push(`${name}:in:${context.route}`)
        const result = next()
        if (result instanceof Promise) {
          return result.then((): void => {
            order.push(`${name}:out`)
          })
        }

        order.push(`${name}:out`)
        return
      }

    for (const count of [1, 2, 3]) {
      order.length = 0
      const handler = new First()
      const dispatcher = PacketDispatcher.of<unknown>().add<First>(handler)
      for (let index = 1; index <= count; index++) {
        dispatcher.use(makeLayer(`m${String(index)}`))
      }

      const channel = quietChannel()
      channel.pipeline.addLast<PacketDispatcher>('dispatcher', dispatcher)
      channel.activate()
      channel.pipeline.fireChannelRead(new Ping())

      const expected: string[] = []
      for (let index = 1; index <= count; index++) {
        expected.push(`m${String(index)}:in:First.ping`)
      }

      for (let index = count; index >= 1; index--) {
        expected.push(`m${String(index)}:out`)
      }

      expect<string[]>(order).toEqual(expected)
    }

    const catcher = new Catcher()
    const badDispatcher = PacketDispatcher.of<unknown>()
      .add<First>(new First())
      .use(
        (
          _context: MiddlewareContext<unknown>,
          next: () => void | Promise<void>,
        ): void => {
          void next()
          void next()
        },
      )
    const badChannel = quietChannel()
    badChannel.pipeline
      .addLast<PacketDispatcher>('dispatcher', badDispatcher)
      .addLast<Catcher>('catcher', catcher)
    badChannel.activate()
    badChannel.pipeline.fireChannelRead(new Ping())
    expect<string[]>(catcher.errors).toEqual(['Next is already called'])

    const nestedTrace: string[] = []
    const nestedChannel = quietChannel()
    const nestedDispatcher = PacketDispatcher.of<unknown>()
      .add<First>(new First())
      .use(
        (
          context: MiddlewareContext<unknown>,
          next: () => void | Promise<void>,
        ): void | Promise<void> => {
          const depth = nestedTrace.length
          nestedTrace.push(`in:${String(depth)}:${context.route}`)
          if (depth === 0) nestedChannel.pipeline.fireChannelRead(new Ping())

          const result = next()
          nestedTrace.push(`out:${String(depth)}`)
          return result
        },
      )
    nestedChannel.pipeline.addLast<PacketDispatcher>(
      'dispatcher',
      nestedDispatcher,
    )
    nestedChannel.activate()
    nestedChannel.pipeline.fireChannelRead(new Ping())
    expect<string[]>(nestedTrace).toEqual([
      'in:0:First.ping',
      'in:1:First.ping',
      'out:1',
      'out:0',
    ])
  })
})
