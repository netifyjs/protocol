import { describe, expect, test } from 'bun:test'

import { PacketDispatcher, on, type Session } from '../../../src/index.ts'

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

describe('PacketDispatcher', (): void => {
  test('takes inherited handlers and refuses two for one packet', (): void => {
    const dispatcher = PacketDispatcher.of<unknown>().add<Second>(new Second())

    expect<() => PacketDispatcher>((): PacketDispatcher =>
      dispatcher.add<First>(new First()),
    ).toThrow('Packet is already handled')
  })
})
