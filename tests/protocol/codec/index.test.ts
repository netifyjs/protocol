import { expect, test } from 'bun:test'
import {
  ByteBuf,
  Channel,
  InboundHandlerAdapter,
  type HandlerContext,
  type Transport,
} from '@netifyjs/netify'

import { BinaryProtocol, Field, Packet, Session } from '../../../src/index.ts'
import { type LineCodec, LineProtocol } from '../../fixtures/lines/index.ts'
import { Notes } from '../../fixtures/tally/index.ts'

/**
 * A socket that never takes a byte
 * @class
 */
class StuckTransport implements Transport {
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
  public pause(): boolean {
    this.paused = true
    return true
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
  channel.pipeline.addLast<LineCodec>('lines', new LineProtocol().codec())
  channel.activate()

  for (let reply = 0; reply < 10; reply++) {
    channel.writeAndFlush(`move ${String(reply)}`)
  }

  await channel.closed

  expect<boolean>(transport.ended).toBe(true)
})

test('rolls back staging before exceptionCaught sends on direct encode errors', async (): Promise<void> => {
  /**
   * Two-field packet whose second field can fail after partial bytes are written
   * @class
   */
  class Pair extends Packet.of({
    /**
     * First numeric field
     */
    first: Field.uint16(),
    /**
     * Bounded second field
     */
    second: Field.uint8({ max: 10 }),
  }) {}

  /**
   * Capturing transport for direct stream writes
   * @class
   */
  class CaptureTransport implements Transport {
    /**
     * Made up peer address
     */
    public readonly remoteAddress: string

    /**
     * Made up peer port
     */
    public readonly remotePort: number

    /**
     * Bytes written to the socket
     */
    public readonly written: Uint8Array[]

    /**
     * Starts empty
     */
    public constructor() {
      this.remoteAddress = '127.0.0.1'
      this.remotePort = 2
      this.written = []
    }

    /**
     * Copies written bytes
     * @param data outbound slice
     */
    public write(data: Uint8Array): number {
      this.written.push(data.slice())
      return data.length
    }

    /**
     * Closes the transport
     */
    public end(): void {
      return
    }

    /**
     * Pauses reads
     */
    public pause(): boolean {
      return true
    }

    /**
     * Resumes reads
     */
    public resume(): void {
      return
    }
  }

  /**
   * Replies with a valid packet upon catching an encode error
   * @class
   */
  class ErrorResponder extends InboundHandlerAdapter {
    /**
     * Count of caught errors
     */
    public errors: number

    /**
     * Starts at zero
     */
    public constructor() {
      super()
      this.errors = 0
    }

    /**
     * Sends a fallback packet on the same session
     * @param context pipeline slot
     */
    public override exceptionCaught(context: HandlerContext): void {
      this.errors += 1
      Session.of(context.channel).send(Pair.of({ first: 7, second: 3 }))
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
  }).add<Pair>(1, Pair)
  const transport = new CaptureTransport()
  const responder = new ErrorResponder()
  const channel = new Channel(transport, {
    /**
     * Silences test logs
     */
    logger: new Notes(),
  })
  channel.pipeline
    .addLast('codec', protocol.codec())
    .addLast('responder', responder)
  channel.activate()

  Session.of(channel).send(Pair.of({ first: 1, second: 99 }))
  await channel.flushed()

  expect<number>(responder.errors).toBe(1)
  const total = transport.written.reduce(
    (sum: number, chunk: Uint8Array): number => sum + chunk.length,
    0,
  )
  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of transport.written) {
    combined.set(chunk, offset)
    offset += chunk.length
  }

  const decoded = protocol.decode(ByteBuf.wrap(combined))
  expect<unknown>(decoded).toEqual(Pair.of({ first: 7, second: 3 }))
  expect<number>(combined.length).toBe(
    (protocol.encode(Pair.of({ first: 7, second: 3 })) ?? new Uint8Array())
      .length,
  )
})
