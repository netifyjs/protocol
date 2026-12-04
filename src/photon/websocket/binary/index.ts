import { BinaryWebSocketFrame, type WebSocketFrame } from '@netifyjs/netify'

import { Frame } from '../../frame/index.ts'
import { TcpFraming } from '../../tcp/framing/index.ts'
import { MessageBridge } from '../message/index.ts'

/**
 * Carries each Photon message as one binary WebSocket message
 * @class
 */
export class BinaryBridge extends MessageBridge {
  /**
   * First byte of every message but an init request
   */
  private static readonly MAGIC: number = 0xf3

  /**
   * Builds and checks the header an init request travels in
   */
  private readonly framing: TcpFraming

  /**
   * @param limit longest message in bytes
   */
  public constructor(limit: number = MessageBridge.defaultLimit) {
    super(limit)

    this.framing = new TcpFraming(limit + TcpFraming.HEADER)
  }

  /**
   * True for a binary frame
   * @param frame a data frame
   */
  protected override starts(frame: WebSocketFrame): boolean {
    return frame instanceof BinaryWebSocketFrame
  }

  /**
   * The message as a reliable frame, without an init request's header
   * @param whole every byte of the message
   */
  protected override decode(whole: Uint8Array): readonly Frame[] {
    if (whole[0] !== TcpFraming.MAGIC) return [Frame.reliable(whole)]

    return [Frame.reliable(this.framing.decode(whole).payload)]
  }

  /**
   * A frame's message as a binary frame, or null
   * @param message anything heading out
   */
  protected override encode(message: unknown): WebSocketFrame | null {
    if (!(message instanceof Frame)) return null

    const bytes = BinaryBridge.isInit(message.payload)
      ? this.framing.encode(Frame.reliable(message.payload))
      : message.payload
    this.check(bytes.length)

    return new BinaryWebSocketFrame(bytes)
  }

  /**
   * Whether a message is an init request
   * @param payload the message
   */
  private static isInit(payload: Uint8Array): boolean {
    return payload[0] !== BinaryBridge.MAGIC || payload[1] === 0
  }
}
