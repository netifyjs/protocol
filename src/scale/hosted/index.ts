import { ByteBuf, Channel, type Transport } from '@netifyjs/netify'

import type { OutletSink } from '../outlet/index.ts'

/**
 * The connection of a session whose client is on another shard
 * @class
 */
export class HostedChannel extends Channel {
  /**
   * Takes bytes that skip the pipeline
   */
  private readonly sink: OutletSink

  /**
   * @param transport stands in for the socket
   * @param sink takes bytes that skip the pipeline
   */
  public constructor(transport: Transport, sink: OutletSink) {
    super(transport)

    this.sink = sink
  }

  /**
   * Sends encoded bytes to the client's shard at once
   * @param bytes ready for the wire
   */
  public override writeEncoded(bytes: Uint8Array | ByteBuf): Promise<void> {
    this.writeEncodedSync(bytes)

    return Promise.resolve()
  }

  /**
   * Sends encoded bytes to the client's shard at once, without a promise
   * @param bytes ready for the wire
   */
  public override writeEncodedSync(bytes: Uint8Array | ByteBuf): void {
    if (bytes instanceof ByteBuf) {
      this.sink(
        bytes.array,
        bytes.arrayOffset + bytes.readerIndex,
        bytes.readableBytes,
      )
    } else {
      this.sink(bytes, 0, bytes.length)
    }
  }

  /**
   * Sends encoded bytes to the client's shard at once, without a promise
   * @param bytes ready for the wire
   */
  public override writeAndFlushEncodedSync(bytes: Uint8Array | ByteBuf): void {
    this.writeEncodedSync(bytes)
  }

  /**
   * Sends encoded bytes to the client's shard at once
   * @param bytes ready for the wire
   */
  public override writeAndFlushEncoded(
    bytes: Uint8Array | ByteBuf,
  ): Promise<void> {
    return this.writeEncoded(bytes)
  }
}
