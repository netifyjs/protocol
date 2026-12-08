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
  guard,
  limit,
  on,
  when,
  type LimitStore,
  type Session,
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
