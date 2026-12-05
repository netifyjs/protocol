import { expect, test } from 'bun:test'

import { Channel, QueueFullError, type Transport } from '@netifyjs/netify'

import { PacketCodec } from '../../src/index.ts'
import {
  RawReply,
  SmartFoxPro,
  type SmartFoxProCodec,
} from '../../src/smartfox/pro/index.ts'
import { Notes } from '../fixtures/tally/index.ts'

/**
 * A socket that never takes a byte
 * @class
 */
class StuckTransport implements Transport {
  /**
   * Streams, not packets
   */
  public readonly datagram: boolean

  /**
   * Made up peer address
   */
  public readonly remoteAddress: string

  /**
   * Made up peer port
   */
  public readonly remotePort: number

  /**
   * Whether the channel hung up
   */
  public ended: boolean

  /**
   * Whether reads are paused
   */
  public paused: boolean

  /**
   * Starts open and reading
   */
  public constructor() {
    this.datagram = false
    this.remoteAddress = '127.0.0.1'
    this.remotePort = 1
    this.ended = false
    this.paused = false
  }

  /**
   * Takes nothing
   */
  public write(): number {
    return 0
  }

  /**
   * Notes the hang up
   */
  public end(): void {
    this.ended = true
  }

  /**
   * Notes the pause
   */
  public pause(): void {
    this.paused = true
  }

  /**
   * Notes the resume
   */
  public resume(): void {
    this.paused = false
  }
}

test('hangs up on a client whose outbox is full', async (): Promise<void> => {
  const transport = new StuckTransport()
  const channel = new Channel(transport, {
    /**
     * Keeps the refusal out of the test output
     */
    logger: new Notes(),
    /**
     * Room for a few replies
     */
    maxPendingBytes: 64,
  })
  channel.pipeline.addLast<SmartFoxProCodec>(
    'smartfox',
    SmartFoxPro.server().codec(),
  )
  await channel.activate()

  for (let reply = 0; reply < 10; reply++) {
    channel.writeAndFlushSync(RawReply.of(['move', String(reply)]))
  }

  await channel.closed

  expect<boolean>(transport.ended).toBe(true)
  expect<boolean[]>([
    PacketCodec.overflowed(
      new Error('Write was refused', { cause: new QueueFullError() }),
    ),
    PacketCodec.overflowed(new Error('Something else')),
  ]).toEqual([true, false])
})
