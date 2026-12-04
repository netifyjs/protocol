import { TextWebSocketFrame, type WebSocketFrame } from '@netifyjs/netify'

import { TextFraming } from '../framing/index.ts'
import { JsonText } from '../json/index.ts'
import { MessageBridge } from '../message/index.ts'
import { PlainText } from '../plain/index.ts'

/**
 * Carries the JavaScript SDK's framed text over WebSocket text messages
 * @class
 */
export class TextBridge extends MessageBridge {
  /**
   * Reads text messages as UTF-8
   */
  private static readonly utf8: TextDecoder = new TextDecoder()

  /**
   * Adds and strips the length prefix
   */
  private readonly framing: TextFraming

  /**
   * @param limit longest message in bytes
   */
  public constructor(limit: number = MessageBridge.defaultLimit) {
    super(limit)

    this.framing = new TextFraming()
  }

  /**
   * True for a text frame
   * @param frame a data frame
   */
  protected override starts(frame: WebSocketFrame): boolean {
    return frame instanceof TextWebSocketFrame
  }

  /**
   * Every payload in a text message, parsed
   * @param whole every byte of the message
   */
  protected override decode(
    whole: Uint8Array,
  ): readonly (JsonText | PlainText)[] {
    return this.framing
      .decode(TextBridge.utf8.decode(whole))
      .map((payload: string): JsonText | PlainText =>
        payload.startsWith(JsonText.MARKER)
          ? JsonText.parse(payload.slice(JsonText.MARKER.length))
          : PlainText.of(payload),
      )
  }

  /**
   * One framed text message for a payload, or null
   * @param message anything heading out
   */
  protected override encode(message: unknown): WebSocketFrame | null {
    const payload = TextBridge.payload(message)
    if (payload === null) return null

    const text = this.framing.encode(payload)
    this.check(Buffer.byteLength(text))

    return new TextWebSocketFrame(text)
  }

  /**
   * The text a message goes out as, or null
   * @param message anything heading out
   */
  private static payload(message: unknown): string | null {
    if (message instanceof JsonText) return message.payload()
    if (message instanceof PlainText) return message.text

    return null
  }
}
