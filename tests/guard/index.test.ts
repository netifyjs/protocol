import { expect, test } from 'bun:test'
import { EmbeddedChannel } from '@netifyjs/netify'

import {
  Blocked,
  Field,
  Guards,
  Hello,
  JsonProtocol,
  MemoryLimitStore,
  Opened,
  Packet,
  PacketDispatcher,
  RedisLimitStore,
  Session,
  on,
  when,
  type LimitStore,
  type RedisLimitClient,
} from '../../src/index.ts'
import { Chat } from '../fixtures/packets/index.ts'

/**
 * Someone giving their name
 * @class
 */
class Login extends Packet.of({ name: Field.string({ max: 16 }) }) {}

/**
 * Counts in a store that answers later, the way Redis would
 * @class
 */
class LateStore implements LimitStore {
  /**
   * Every key it was asked about
   */
  public readonly keys: string[]

  /**
   * Starts with nothing counted
   */
  public constructor() {
    this.keys = []
  }

  /**
   * Lets the first two through
   * @param key who is counted
   */
  public take(key: string): Promise<boolean> {
    this.keys.push(key)
    return Promise.resolve(this.keys.length <= 2)
  }
}

/**
 * Where the lounge counts lines
 */
const store = new LateStore()

/**
 * Guards for anonymous sessions
 */
const anonymous = Guards.for()

/**
 * Guards for sessions identified by a string name
 */
const named = Guards.for<string>()

/**
 * A chat room that notes what got through and what didn't
 * @class
 */
class Room {
  /**
   * Lines that reached the handler
   */
  public readonly heard: string[]

  /**
   * Lines a guard turned away, with why
   */
  public readonly refused: string[]

  /**
   * Starts quiet
   */
  public constructor() {
    this.heard = []
    this.refused = []
  }

  /**
   * Notes a line
   * @param session who said it
   * @param packet the line
   */
  @on<Chat>(Chat)
  @Guards.limit<Chat>(2, 200)
  public chat(session: Session, packet: Chat): void {
    this.heard.push(packet.text)
  }

  /**
   * Notes a line that was turned away
   * @param session who said it
   * @param event what was stopped and why
   */
  @when<Blocked>(Blocked)
  public blocked(session: Session, event: Blocked): void {
    this.refused.push(`${(event.packet as Chat).text} ${event.reason}`)
  }
}

/**
 * A room that wants a name first and counts lines in a shared store
 * @class
 */
class Lounge extends Room {
  /**
   * Takes a name
   * @param session who it is
   * @param packet their name
   */
  @on<Login>(Login)
  public login(session: Session<string>, packet: Login): void {
    session.user = packet.name
  }

  /**
   * Notes a line from someone with a name
   * @param session who said it
   * @param packet the line
   */
  @on<Chat>(Chat)
  @named.guard<Chat>((session: Session<string>): string | null =>
    session.user === null ? 'Login is needed' : null,
  )
  @named.limit<Chat>(5, 'minute', {
    /**
     * Counts each name
     * @param session who said it
     */
    key: (session: Session<string>): string => session.user ?? '',
    /**
     * Shared with other processes
     */
    store,
  })
  public override chat(session: Session<string>, packet: Chat): void {
    this.heard.push(`${session.user ?? ''} ${packet.text}`)
  }
}

const protocol = JsonProtocol.of()
  .add<Chat>('chat', Chat)
  .add<Login>('login', Login)

/**
 * A packet's bytes as a client would send them
 * @param packet what's sent
 */
const wire = (packet: object): Uint8Array =>
  protocol.encode(packet) ?? new Uint8Array()

/**
 * A line said in room 1
 * @param text what's said
 */
const line = (text: string): Uint8Array => wire(Chat.of({ room: 1, text }))

test('lets each session send a set number of packets in each window', async (): Promise<void> => {
  const room = new Room()
  const dispatcher = PacketDispatcher.of().add<Room>(room)
  const ada = EmbeddedChannel.of(protocol.codec(), dispatcher)
  const bo = EmbeddedChannel.of(protocol.codec(), dispatcher)

  ada.writeInbound(line('a1'), line('a2'), line('a3'))
  bo.writeInbound(line('b1'))
  await Bun.sleep(120)
  ada.writeInbound(line('a4'), line('a5'))

  expect<string[]>(room.heard).toEqual(['a1', 'a2', 'b1', 'a4'])
  expect<string[]>(room.refused).toEqual([
    'a3 Rate is limited',
    'a5 Rate is limited',
  ])
})

test('runs your own checks and keyed limits from any store in order', async (): Promise<void> => {
  const lounge = new Lounge()
  const channel = EmbeddedChannel.of(
    protocol.codec(),
    PacketDispatcher.of<string>().add<Lounge>(lounge),
  )

  channel.writeInbound(
    line('early'),
    wire(Login.of({ name: 'ada' })),
    line('x'),
    line('y'),
    line('z'),
  )
  while (lounge.heard.length + lounge.refused.length < 4) await channel.settle()

  expect<string[]>(lounge.heard).toEqual(['ada x', 'ada y'])
  expect<string[]>(lounge.refused).toEqual([
    'early Login is needed',
    'z Rate is limited',
  ])
  expect<string[]>(store.keys).toEqual([
    'Lounge.chat:ada',
    'Lounge.chat:ada',
    'Lounge.chat:ada',
  ])

  const memory = new MemoryLimitStore()
  const takes = [1, 2, 3].map((): boolean => memory.take('ada', 2, 1000))
  expect<boolean[]>(takes).toEqual([true, true, false])
  expect<boolean>(memory.take('bo', 2, 1000)).toBe(true)

  const capped = new MemoryLimitStore(2)
  expect<boolean>(capped.take('admin', 1, 60_000)).toBe(true)
  expect<boolean>(capped.take('admin', 1, 60_000)).toBe(false)
  expect<boolean>(capped.take('other', 1, 60_000)).toBe(true)
  expect<boolean>(capped.take('flood', 1, 60_000)).toBe(false)
  expect<boolean>(capped.take('admin', 1, 60_000)).toBe(false)

  expect<string>(MemoryLimitStore.sourceKey('::ffff:127.0.0.1')).toBe(
    '127.0.0.1',
  )
  expect<string>(MemoryLimitStore.sourceKey('::ffff:7f00:1')).toBe('127.0.0.1')
  expect<string>(MemoryLimitStore.sourceKey('2001:db8:0:1::1')).toBe(
    '2001:db8:0:1::/64',
  )
  expect<string>(
    MemoryLimitStore.sourceKey('2001:0DB8:0000:0001:abcd:ef01::99%eth0'),
  ).toBe('2001:db8:0:1::/64')

  const flooded = new MemoryLimitStore(3)
  expect<boolean>(flooded.take('attacker', 2, 60_000)).toBe(true)
  expect<boolean>(flooded.take('attacker', 2, 60_000)).toBe(true)
  expect<boolean>(flooded.take('attacker', 2, 60_000)).toBe(false)
  expect<boolean>(flooded.take('spoof1', 5, 60_000)).toBe(true)
  expect<boolean>(flooded.take('spoof2', 5, 60_000)).toBe(true)
  expect<boolean>(flooded.take('legit', 5, 60_000)).toBe(true)
  expect<boolean>(flooded.take('attacker', 2, 60_000)).toBe(false)
})

test('counts across nodes with RedisLimitStore and falls back on errors', async (): Promise<void> => {
  const calls: string[][] = []
  let reply: number | Error = 1
  const fakeRedis: RedisLimitClient = {
    send: (_command: string, args: string[]): Promise<unknown> => {
      calls.push(args)
      if (reply instanceof Error) return Promise.reject(reply)
      return Promise.resolve(reply)
    },
  }

  const distributed = new RedisLimitStore({
    redis: fakeRedis,
    prefix: 'app:limit',
  })
  expect<boolean>(await distributed.take('ada', 5, 1000)).toBe(true)
  reply = 0
  expect<boolean>(await distributed.take('ada', 5, 1000)).toBe(false)
  expect<string | undefined>(calls[0]?.[2]).toBe('app:limit:ada')
  expect<string | undefined>(calls[0]?.[3]).toBe('5')
  expect<string | undefined>(calls[0]?.[4]).toBe('1000')

  reply = new Error('Redis down')
  expect<boolean>(await distributed.take('fallback-user', 1, 60_000)).toBe(true)
  expect<boolean>(await distributed.take('fallback-user', 1, 60_000)).toBe(
    false,
  )

  const strict = new RedisLimitStore({ redis: fakeRedis, onError: 'deny' })
  expect<boolean>(await strict.take('any', 5, 1000)).toBe(false)

  const open = new RedisLimitStore({ redis: fakeRedis, onError: 'allow' })
  expect<boolean>(await open.take('any', 5, 1000)).toBe(true)

  const loud = new RedisLimitStore({ redis: fakeRedis, onError: 'throw' })
  const thrown = await loud
    .take('any', 5, 1000)
    .catch((error: unknown): unknown => error)
  expect<string>(thrown instanceof Error ? thrown.message : '').toBe(
    'Limit store failed',
  )

  expect<() => RedisLimitStore>(
    (): RedisLimitStore =>
      new RedisLimitStore({ redis: fakeRedis, prefix: '' }),
  ).toThrow('Limit prefix is invalid')
})

test('scopes rate limit meter slots per dispatcher', (): void => {
  for (let index = 0; index < 20; index++) {
    PacketDispatcher.of().add<Room>(new Room())
  }

  const fresh = new Room()
  const channel = EmbeddedChannel.of(
    protocol.codec(),
    PacketDispatcher.of().add<Room>(fresh),
  )
  channel.writeInbound(line('one'))

  expect<number>(Session.of(channel).internals.meters.length).toBe(1)
})

test('refuses guards that could never run', (): void => {
  expect<() => void>((): void => {
    Guards.limit(0, 'second')
  }).toThrow('Limit count is invalid')
  expect<() => void>((): void => {
    Guards.limit(1, -5)
  }).toThrow('Limit window is invalid')
  expect<() => void>((): void => {
    Guards.limit(1, 'second', { store: new MemoryLimitStore() })
  }).toThrow('Limit with a store needs a key')

  /**
   * A guard with nothing to guard
   * @class
   */
  class Stray {
    /**
     * Never routed
     */
    @Guards.limit(1, 'second')
    public loose(): void {
      return
    }
  }

  /**
   * A guard on an event
   * @class
   */
  class Greeter {
    /**
     * Events can't be turned away
     */
    @when<Opened>(Opened)
    @Guards.limit(1, 'second')
    public opened(): void {
      return
    }
  }

  expect<() => void>((): void => {
    PacketDispatcher.of().add<Stray>(new Stray())
  }).toThrow('Guard needs a route')
  expect<() => void>((): void => {
    PacketDispatcher.of().add<Greeter>(new Greeter())
  }).toThrow('Event cannot be guarded')
})

test('enforces weighted rate limits on session meters, memory store and Redis store', async (): Promise<void> => {
  /**
   * Weighted chat room counting characters against a budget
   * @class
   */
  class WeightedRoom {
    /**
     * Messages allowed through
     */
    public readonly heard: string[]

    /**
     * Messages blocked with reasons
     */
    public readonly refused: string[]

    /**
     * Starts empty
     */
    public constructor() {
      this.heard = []
      this.refused = []
    }

    /**
     * Charges the text length against a budget of 10 per second
     * @param session who sent it
     * @param packet the chat line
     */
    @on<Chat>(Chat)
    @Guards.limit<Chat>(10, 'second', {
      /**
       * Weight equals the text length
       * @param packet the chat line
       */
      weight: (packet: Chat): number => packet.text.length,
    })
    public chat(session: Session, packet: Chat): void {
      this.heard.push(packet.text)
    }

    /**
     * Notes blocked messages
     * @param session who sent it
     * @param event blocked packet details
     */
    @when<Blocked>(Blocked)
    public blocked(session: Session, event: Blocked): void {
      this.refused.push(`${(event.packet as Chat).text}:${event.reason}`)
    }
  }

  const weighted = new WeightedRoom()
  const channel = EmbeddedChannel.of(
    protocol.codec(),
    PacketDispatcher.of().add<WeightedRoom>(weighted),
  )

  channel.writeInbound(
    line('abcd'),
    line('efghij'),
    line('x'),
    line(''),
    line('01234567890'),
  )

  expect<string[]>(weighted.heard).toEqual(['abcd', 'efghij'])
  expect<string[]>(weighted.refused).toEqual([
    'x:Rate is limited',
    ':Rate is limited',
    '01234567890:Rate is limited',
  ])

  const memory = new MemoryLimitStore()
  expect<boolean>(memory.take('heavy', 10, 60_000, 4)).toBe(true)
  expect<boolean>(memory.take('heavy', 10, 60_000, 6)).toBe(true)
  expect<boolean>(memory.take('heavy', 10, 60_000, 1)).toBe(false)
  expect<boolean>(memory.take('invalid', 10, 60_000, 0)).toBe(false)
  expect<boolean>(memory.take('invalid', 10, 60_000, 11)).toBe(false)

  const redisCalls: string[][] = []
  let failRedis = false
  const fakeRedis: RedisLimitClient = {
    /**
     * Captures Lua script arguments
     * @param command Redis command
     * @param args command arguments
     */
    send: (command: string, args: string[]): Promise<unknown> => {
      redisCalls.push([command, ...args])
      if (failRedis) return Promise.reject(new Error('offline'))
      return Promise.resolve(1)
    },
  }
  const redisStore = new RedisLimitStore({
    /**
     * Fake Redis client
     */
    redis: fakeRedis,
  })
  expect<boolean>(await redisStore.take('node', 10, 1000, 3)).toBe(true)
  expect<string | undefined>(redisCalls[0]?.[6]).toBe('3')
  expect<boolean>(await redisStore.take('node', 10, 1000, 0)).toBe(false)
  expect<boolean>(await redisStore.take('node', 10, 1000, 11)).toBe(false)

  failRedis = true
  expect<boolean>(await redisStore.take('fb', 10, 60_000, 7)).toBe(true)
  expect<boolean>(await redisStore.take('fb', 10, 60_000, 4)).toBe(false)

  const scriptCommands: string[][] = []
  let loaded = false
  const shaRedis: RedisLimitClient = {
    /**
     * Simulates NOSCRIPT on first EVALSHA and accepts EVAL fallback
     * @param command Redis command
     * @param args command arguments
     */
    send: (command: string, args: string[]): Promise<unknown> => {
      scriptCommands.push([command, ...args])
      if (command === 'EVALSHA' && !loaded) {
        return Promise.reject(new Error('NOSCRIPT No matching script'))
      }

      if (command === 'EVAL') loaded = true
      return Promise.resolve(1)
    },
  }
  const shaStore = new RedisLimitStore({
    /**
     * Fake Redis with script cache
     */
    redis: shaRedis,
  })
  expect<boolean>(await shaStore.take('user', 10, 1000, 0.0001)).toBe(true)
  expect<string | undefined>(scriptCommands[0]?.[0]).toBe('EVALSHA')
  expect<string | undefined>(scriptCommands[1]?.[0]).toBe('EVAL')
  expect<boolean>(
    scriptCommands[1]?.[1]?.includes("string.format('%.6f', nextDue)") === true,
  ).toBe(true)
  expect<boolean>(
    scriptCommands[1]?.[1]?.includes('math.max(0.001, interval * cost)') ===
      true,
  ).toBe(true)

  expect<boolean>(await shaStore.take('user', 10, 1000, 1)).toBe(true)
  expect<string | undefined>(scriptCommands[2]?.[0]).toBe('EVALSHA')
  expect<boolean>(await shaStore.take('user', 0, 1000)).toBe(false)
  expect<boolean>(await shaStore.take('user', 10, 0)).toBe(false)
  expect<() => RedisLimitStore>(
    (): RedisLimitStore =>
      new RedisLimitStore({
        /**
         * Fake Redis client
         */
        redis: shaRedis,
        /**
         * Invalid error policy
         */
        onError: 'bogus' as 'deny',
      }),
  ).toThrow('Limit error policy is invalid')
})

test('applies class-level guards and shared limits in inheritance order on packet routes', (): void => {
  const trace: string[] = []

  /**
   * Second packet type sharing a controller budget
   * @class
   */
  class Action extends Packet.of({ kind: Field.string({ max: 16 }) }) {}

  /**
   * Base controller with a shared rate limit and login guard
   * @class
   */
  @named.guard((session: Session<string>): string | null => {
    trace.push('base')
    return session.user === null ? 'Login is needed' : null
  })
  @named.limit(2, 500)
  class BaseController {
    /**
     * Notes each accepted route call
     */
    public readonly handled: string[]

    /**
     * Notes each blocked packet with its reason
     */
    public readonly refused: string[]

    /**
     * Counts Opened events
     */
    public openedCount: number

    /**
     * Starts empty
     */
    public constructor() {
      this.handled = []
      this.refused = []
      this.openedCount = 0
    }

    /**
     * Event listener left unguarded by class decorators
     */
    @when<Opened>(Opened)
    public opened(): void {
      this.openedCount += 1
    }

    /**
     * Captures blocked packets
     * @param session who sent it
     * @param event blocked details
     */
    @when<Blocked>(Blocked)
    public blocked(session: Session<string>, event: Blocked): void {
      this.refused.push(event.reason)
    }

    /**
     * Handles chat packets under the shared class budget
     * @param session who sent it
     * @param packet chat line
     */
    @on<Chat>(Chat)
    public chat(session: Session<string>, packet: Chat): void {
      this.handled.push(`chat:${packet.text}`)
    }
  }

  /**
   * Subclass adding another class guard and a method guard
   * @class
   */
  @named.guard((session: Session<string>): string | null => {
    trace.push('sub')
    return session.user === 'banned' ? 'User is banned' : null
  })
  class SubController extends BaseController {
    /**
     * Handles actions with a method guard after class guards
     * @param session who sent it
     * @param packet requested action
     */
    @on<Action>(Action)
    @named.guard<Action>(
      (_session: Session<string>, packet: Action): string | null => {
        trace.push('method')
        return packet.kind === 'forbidden' ? 'Action is forbidden' : null
      },
    )
    public action(session: Session<string>, packet: Action): void {
      this.handled.push(`action:${packet.kind}`)
    }
  }

  const wired = JsonProtocol.of()
    .add<Chat>('chat', Chat)
    .add<Action>('action', Action)
  const encode = (packet: object): Uint8Array =>
    wired.encode(packet) ?? new Uint8Array()

  const controller = new SubController()
  const channel = EmbeddedChannel.of(
    wired.codec(),
    PacketDispatcher.of<string>().add<SubController>(controller),
  )

  expect<number>(controller.openedCount).toBe(1)

  channel.writeInbound(encode(Action.of({ kind: 'jump' })))
  expect<string[]>(controller.refused).toEqual(['Login is needed'])
  expect<string[]>(trace).toEqual(['base'])

  Session.of<string>(channel).user = 'ada'
  trace.length = 0

  channel.writeInbound(
    encode(Chat.of({ room: 1, text: 'one' })),
    encode(Action.of({ kind: 'jump' })),
    encode(Chat.of({ room: 1, text: 'over' })),
  )

  expect<string[]>(controller.handled).toEqual(['chat:one', 'action:jump'])
  expect<string[]>(controller.refused).toEqual([
    'Login is needed',
    'Rate is limited',
  ])
  expect<string[]>(trace).toEqual([
    'base',
    'sub',
    'base',
    'sub',
    'method',
    'base',
  ])

  /**
   * Guarded class with only an event listener and no packet routes
   * @class
   */
  @anonymous.guard((): string | null => null)
  class EventsOnly {
    /**
     * Event listener alone cannot satisfy a class guard
     */
    @when<Opened>(Opened)
    public opened(): void {
      return
    }
  }

  /**
   * Rate-limited class with no routed methods
   * @class
   */
  @anonymous.limit(1, 'second')
  class EmptyGuarded {
    /**
     * Plain helper method without a route
     */
    public helper(): void {
      return
    }
  }

  expect<() => void>((): void => {
    PacketDispatcher.of<unknown>().add<EventsOnly>(new EventsOnly())
  }).toThrow('Guard needs a route')
  expect<() => void>((): void => {
    PacketDispatcher.of<unknown>().add<EmptyGuarded>(new EmptyGuarded())
  }).toThrow('Guard needs a route')
})

test('enforces version and feature requirements with requires on methods and classes', (): void => {
  /**
   * Voice packet needing both version 2 and voice plus opus features
   * @class
   */
  class Voice extends Packet.of({ data: Field.string({ max: 16 }) }) {}

  /**
   * Replay packet gated by a class-level requirement
   * @class
   */
  class Replay extends Packet.of({ id: Field.uint32() }) {}

  /**
   * Method-level requires on version and features
   * @class
   */
  class VoiceRoutes {
    /**
     * Accepted packets
     */
    public readonly heard: string[]

    /**
     * Blocked reasons
     */
    public readonly refused: string[]

    /**
     * Starts empty
     */
    public constructor() {
      this.heard = []
      this.refused = []
    }

    /**
     * Requires version 2
     * @param session connection
     * @param packet chat line
     */
    @on<Chat>(Chat)
    @Guards.requires({
      /**
       * Minimum version
       */
      version: 2,
    })
    public chat(session: Session, packet: Chat): void {
      this.heard.push(`chat:${packet.text}`)
    }

    /**
     * Requires voice and opus features with a custom reason
     * @param session connection
     * @param packet voice frame
     */
    @on<Voice>(Voice)
    @Guards.requires({
      /**
       * Minimum version
       */
      version: 2,
      /**
       * Primary feature
       */
      feature: 'voice',
      /**
       * Extra features
       */
      features: ['opus'],
      /**
       * Custom refusal message
       */
      reason: 'Voice requires upgrade',
    })
    public voice(session: Session, packet: Voice): void {
      this.heard.push(`voice:${packet.data}`)
    }

    /**
     * Captures blocked packets
     * @param session connection
     * @param event blocked details
     */
    @when<Blocked>(Blocked)
    public blocked(session: Session, event: Blocked): void {
      this.refused.push(event.reason)
    }
  }

  /**
   * Class-level requires for replay support
   * @class
   */
  @anonymous.requires({
    /**
     * Required feature
     */
    feature: 'replay',
  })
  class ReplayRoutes {
    /**
     * Accepted replay ids
     */
    public readonly ids: number[]

    /**
     * Starts empty
     */
    public constructor() {
      this.ids = []
    }

    /**
     * Records a replay id
     * @param session connection
     * @param packet replay request
     */
    @on<Replay>(Replay)
    public replay(session: Session, packet: Replay): void {
      this.ids.push(packet.id)
    }
  }

  const serverProtocol = JsonProtocol.of({
    /**
     * Server role
     */
    role: 'server',
  })
    .add<Chat>('chat', Chat)
    .add<Voice>('voice', Voice)
    .add<Replay>('replay', Replay)
    .versioned({
      /**
       * Newest supported version
       */
      version: 3,
      /**
       * Oldest supported version
       */
      oldest: 1,
      /**
       * Supported server features
       */
      features: ['voice', 'opus', 'replay'],
    })

  const clientProtocol = JsonProtocol.of({
    /**
     * Client role for encoding Hello
     */
    role: 'client',
  })
    .add<Chat>('chat', Chat)
    .add<Voice>('voice', Voice)
    .add<Replay>('replay', Replay)
    .versioned({
      /**
       * Client version
       */
      version: 3,
      /**
       * Oldest version
       */
      oldest: 1,
      /**
       * Client features
       */
      features: ['voice', 'opus', 'replay'],
    })

  const encodeClient = (packet: object): Uint8Array =>
    clientProtocol.encode(packet) ?? new Uint8Array()

  const oldRoutes = new VoiceRoutes()
  const oldReplays = new ReplayRoutes()
  const oldChannel = EmbeddedChannel.of(
    serverProtocol.codec(),
    PacketDispatcher.of<unknown>()
      .add<VoiceRoutes>(oldRoutes)
      .add<ReplayRoutes>(oldReplays),
  )
  oldChannel.writeInbound(
    encodeClient(Hello.of({ newest: 1, oldest: 1, features: [] })),
    encodeClient(Chat.of({ room: 1, text: 'v1' })),
    encodeClient(Voice.of({ data: 'a' })),
    encodeClient(Replay.of({ id: 7 })),
  )

  expect<string[]>(oldRoutes.heard).toEqual([])
  expect<number[]>(oldReplays.ids).toEqual([])
  expect<string[]>(oldRoutes.refused).toEqual([
    'Version is too old',
    'Voice requires upgrade',
    'Feature is missing',
  ])

  const modernRoutes = new VoiceRoutes()
  const modernReplays = new ReplayRoutes()
  const modernChannel = EmbeddedChannel.of(
    serverProtocol.codec(),
    PacketDispatcher.of<unknown>()
      .add<VoiceRoutes>(modernRoutes)
      .add<ReplayRoutes>(modernReplays),
  )
  modernChannel.writeInbound(
    encodeClient(
      Hello.of({ newest: 2, oldest: 2, features: ['voice', 'replay'] }),
    ),
    encodeClient(Chat.of({ room: 1, text: 'v2' })),
    encodeClient(Voice.of({ data: 'no-opus' })),
    encodeClient(Replay.of({ id: 9 })),
  )

  expect<boolean>(Session.of<unknown>(modernChannel).has('voice')).toBe(true)
  expect<boolean>(Session.of<unknown>(modernChannel).has('opus')).toBe(false)
  expect<string[]>(modernRoutes.heard).toEqual(['chat:v2'])
  expect<number[]>(modernReplays.ids).toEqual([9])
  expect<string[]>(modernRoutes.refused).toEqual(['Voice requires upgrade'])

  expect<() => unknown>((): unknown => Guards.requires({})).toThrow(
    'Requirement is missing',
  )
  expect<() => unknown>((): unknown =>
    Guards.requires({
      /**
       * Zero is invalid
       */
      version: 0,
    }),
  ).toThrow('Version is invalid')
  expect<() => unknown>((): unknown =>
    Guards.requires({
      /**
       * Empty feature is invalid
       */
      feature: '',
    }),
  ).toThrow('Feature is invalid')
  expect<() => unknown>((): unknown =>
    Guards.requires({
      /**
       * Empty feature entry is invalid
       */
      features: ['ok', ''],
    }),
  ).toThrow('Feature is invalid')
  expect<() => unknown>((): unknown =>
    Guards.requires({
      /**
       * Valid version
       */
      version: 1,
      /**
       * Empty reason is invalid
       */
      reason: '',
    }),
  ).toThrow('Reason is invalid')
})

test('Guards.for scopes guard and limit decorators to one user type', (): void => {
  type Player = {
    /**
     * Player account name
     */
    readonly name: string
  }

  /**
   * Emote packet sent by a player
   * @class
   */
  class Emote extends Packet.of({
    /**
     * Emote identifier
     */
    kind: Field.string({ max: 16 }),
  }) {}

  const guards = Guards.for<Player>()
  const { guard: playerGuard, limit: playerLimit } = Guards.for<Player>()

  /**
   * Turns away sessions without a logged in player
   * @param session active connection
   */
  const loggedIn = (session: Session<Player>): string | null =>
    session.user === null ? 'Login is needed' : null

  /**
   * Rejects shouty chat lines
   * @param session active connection
   * @param packet incoming chat message
   */
  const noShout = (session: Session<Player>, packet: Chat): string | null =>
    packet.text.startsWith('!') && session.user?.name !== 'mod'
      ? 'No shouting'
      : null

  /**
   * Handler class using user-scoped class and method guards
   * @class
   */
  @guards.guard(loggedIn)
  @guards.limit(2, 'second', {
    /**
     * Counts per player name
     * @param session active connection
     */
    key: (session: Session<Player>): string => session.user?.name ?? 'guest',
  })
  class Social {
    /**
     * Accepted lines and emotes
     */
    public readonly heard: string[]

    /**
     * Refusal reasons emitted by guards
     */
    public readonly refused: string[]

    /**
     * Starts empty
     */
    public constructor() {
      this.heard = []
      this.refused = []
    }

    /**
     * Accepts a chat line
     * @param session active connection
     * @param packet incoming chat message
     */
    @on<Chat>(Chat)
    @guards.guard<Chat>(noShout)
    public chat(session: Session<Player>, packet: Chat): void {
      this.heard.push(`${session.user?.name ?? ''}:${packet.text}`)
    }

    /**
     * Accepts an emote
     * @param session active connection
     * @param packet incoming emote
     */
    @on<Emote>(Emote)
    public emote(session: Session<Player>, packet: Emote): void {
      this.heard.push(`${session.user?.name ?? ''}:${packet.kind}`)
    }

    /**
     * Records blocked events
     * @param _session active connection
     * @param event why a packet was refused
     */
    @when<Blocked>(Blocked)
    public blocked(_session: Session<Player>, event: Blocked): void {
      this.refused.push(event.reason)
    }
  }

  /**
   * Handler class using destructured scoped decorators
   * @class
   */
  @playerGuard(loggedIn)
  @playerLimit(1, 'second')
  class PingHandler {
    /**
     * Accepted ping count
     */
    public count: number

    /**
     * Starts at zero
     */
    public constructor() {
      this.count = 0
    }

    /**
     * Records a login packet
     * @param session active connection
     * @param packet login payload
     */
    @on<Login>(Login)
    public ping(session: Session<Player>, packet: Login): void {
      if (session.user !== null && packet.name.length > 0) this.count += 1
    }
  }

  const social = new Social()
  const pingHandler = new PingHandler()
  const protocol = JsonProtocol.of()
    .add<Chat>('chat', Chat)
    .add<Emote>('emote', Emote)
    .add<Login>('login', Login)
  const channel = EmbeddedChannel.of(
    protocol.codec(),
    PacketDispatcher.of<Player>()
      .add<Social>(social)
      .add<PingHandler>(pingHandler),
  )

  const send = (packet: object): void => {
    const out = EmbeddedChannel.of(protocol.codec())
    out.writeOutbound(packet)
    const frame = out.readOutbound()
    if (frame !== null) channel.writeInbound(frame)
  }

  send(Chat.of({ room: 1, text: 'hi' }))
  expect<string[]>(social.heard).toEqual([])
  expect<string[]>(social.refused).toEqual(['Login is needed'])

  Session.of<Player>(channel).user = { name: 'ada' }

  send(Chat.of({ room: 1, text: '!loud' }))
  send(Chat.of({ room: 1, text: 'hello' }))
  send(Emote.of({ kind: 'wave' }))
  send(Login.of({ name: 'a' }))
  send(Login.of({ name: 'b' }))

  expect<string[]>(social.heard).toEqual(['ada:hello'])
  expect<string[]>(social.refused).toEqual([
    'Login is needed',
    'No shouting',
    'Rate is limited',
    'Rate is limited',
  ])
  expect<number>(pingHandler.count).toBe(1)
  expect<string>(MemoryLimitStore.sourceKey('[fe80::1%eth0]')).toBe(
    'fe80:0:0:0::/64',
  )
  expect<string>(MemoryLimitStore.sourceKey('fe80::1%eth0')).toBe(
    'fe80:0:0:0::/64',
  )
  expect<string>(MemoryLimitStore.sourceKey('[fe80::1]')).toBe(
    'fe80:0:0:0::/64',
  )
})

test('evicts quiet keys behind saturated head entries at capacity', (): void => {
  const capped = new MemoryLimitStore(10)

  for (let index = 0; index < 8; index++) {
    const key = `blocked-${String(index)}`
    expect<boolean>(capped.take(key, 1, 60_000)).toBe(true)
    expect<boolean>(capped.take(key, 1, 60_000)).toBe(false)
  }

  expect<boolean>(capped.take('quiet-0', 5, 60_000)).toBe(true)
  expect<boolean>(capped.take('quiet-1', 5, 60_000)).toBe(true)

  expect<boolean>(capped.take('fresh-0', 5, 60_000)).toBe(true)
  expect<boolean>(capped.take('fresh-1', 5, 60_000)).toBe(true)

  for (let index = 0; index < 8; index++) {
    expect<boolean>(capped.take(`blocked-${String(index)}`, 1, 60_000)).toBe(
      false,
    )
  }
})

test('keeps limits apart for two dispatchers on one connection', (): void => {
  const heard: string[] = []

  /**
   * One login an hour
   * @class
   */
  class Door {
    /**
     * Notes the login
     */
    @on<Login>(Login)
    @Guards.limit<Login>(1, 'hour')
    public login(): void {
      heard.push('login')
    }
  }

  /**
   * Plenty of chat a second
   * @class
   */
  class Hall {
    /**
     * Notes the line
     */
    @on<Chat>(Chat)
    @Guards.limit<Chat>(1000, 'second')
    public chat(): void {
      heard.push('chat')
    }
  }

  const channel = EmbeddedChannel.of(
    PacketDispatcher.of().add<Door>(new Door()),
    PacketDispatcher.of().add<Hall>(new Hall()),
  )
  const line = Chat.of({ room: 1, text: 'hi' })
  const login = Login.of({ name: 'ada' })
  channel.writeInbound(line, login, line, login)

  expect<string[]>(heard).toEqual(['chat', 'login', 'chat'])
})
