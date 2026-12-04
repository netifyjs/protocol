import type { ByteBuf, HandlerContext } from '@netifyjs/netify'

import { PacketCodec, Protocol } from '../../../src/index.ts'

/**
 * Text lines ending in a newline, the smallest protocol that can move
 * @class
 */
export class LineProtocol extends Protocol {
  /**
   * Turns text into bytes
   */
  private readonly encoder: TextEncoder

  /**
   * Both ends speak it the same way
   */
  public constructor() {
    super('server')

    this.encoder = new TextEncoder()
  }

  /**
   * A fresh pipeline handler for one connection
   */
  public codec(): LineCodec {
    return new LineCodec(this)
  }

  /**
   * A line as bytes, or null for anything else
   * @param packet what's being sent
   */
  public encode(packet: unknown): Uint8Array | null {
    return typeof packet === 'string'
      ? this.encoder.encode(`${packet}\n`)
      : null
  }
}

/**
 * Splits a stream into lines
 * @class
 */
export class LineCodec extends PacketCodec<string> {
  /**
   * @param protocol writes the lines
   */
  public constructor(protocol: LineProtocol) {
    super(protocol)
  }

  /**
   * Reads every whole line
   * @param context the connection
   * @param input bytes so far
   * @param out where finished lines go
   */
  protected override decode(
    context: HandlerContext,
    input: ByteBuf,
    out: string[],
  ): void {
    for (;;) {
      const end = input.indexOf(10)
      if (end === -1) return

      const start = input.readerIndex
      const line = input.readString(end - start)
      input.skipBytes(1)
      this.push(out, line, start)
    }
  }
}
