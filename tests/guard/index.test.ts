import { expect, test } from 'bun:test'

import { EmbeddedChannel } from '@netifyjs/netify'

import {
  Blocked,
  Field,
  JsonProtocol,
  MemoryLimitStore,
  Opened,
  Packet,
  PacketDispatcher,
  RedisLimitStore,
  Session,
  guard,
  limit,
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
  @limit<Chat>(2, 200)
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
  @guard<Chat, string>((session: Session<string>): string | null =>
    session.user === null ? 'Login is needed' : null,
  )
  @limit<Chat, string>(5, 'minute', {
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

  expect<number>(Session.of(channel).meters.length).toBe(1)
})

test('refuses guards that could never run', (): void => {
  expect<() => void>((): void => {
    limit(0, 'second')
  }).toThrow('Limit count is invalid')
  expect<() => void>((): void => {
    limit(1, -5)
  }).toThrow('Limit window is invalid')
  expect<() => void>((): void => {
    limit(1, 'second', { store: new MemoryLimitStore() })
  }).toThrow('Limit with a store needs a key')

  /**
   * A guard with nothing to guard
   * @class
   */
  class Stray {
    /**
     * Never routed
     */
    @limit(1, 'second')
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
    @limit(1, 'second')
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
    @limit<Chat>(10, 'second', {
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
