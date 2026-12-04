import { DecoderError } from '@netifyjs/netify'

import { JsonReply } from '../../../packet/extension/json/reply/index.ts'
import { JsonRequest } from '../../../packet/extension/json/request/index.ts'

/**
 * Loosely typed fields of a parsed JSON object
 */
type Fields = Record<string, unknown>

/**
 * The JSON flavour of extension messages
 * @class
 */
export class JsonFormat {
  /**
   * A client's message, or null if it isn't an extension message
   * @param text the whole message
   */
  public readRequest(text: string): JsonRequest | null {
    const body = this.bodyOf(text)
    if (body === null) return null

    return JsonRequest.of(
      typeof body['x'] === 'string' ? body['x'] : '',
      typeof body['c'] === 'string' ? body['c'] : '',
      typeof body['r'] === 'number' ? body['r'] : -1,
      body['p'] ?? null,
    )
  }

  /**
   * A server's message, or null if it isn't an extension message
   * @param text the whole message
   */
  public readReply(text: string): JsonReply | null {
    const body = this.bodyOf(text)
    if (body === null) return null

    return JsonReply.of(
      typeof body['r'] === 'number' ? body['r'] : -1,
      body['o'] ?? null,
    )
  }

  /**
   * The text of a client's message
   * @param packet what to send
   */
  public writeRequest(packet: JsonRequest): string {
    return JSON.stringify({
      t: 'xt',
      b: {
        x: packet.extension,
        c: packet.command,
        r: packet.room,
        p: packet.data,
      },
    })
  }

  /**
   * The text of a server's message
   * @param packet what to send
   */
  public writeReply(packet: JsonReply): string {
    return JSON.stringify({ t: 'xt', b: { r: packet.room, o: packet.data } })
  }

  /**
   * The b object of an extension message, or null
   * @param text the whole message
   */
  private bodyOf(text: string): Fields | null {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (cause) {
      throw new DecoderError('Invalid JSON', { cause })
    }

    const message = this.fieldsOf(parsed)
    if (message?.['t'] !== 'xt') return null

    return this.fieldsOf(message['b'])
  }

  /**
   * A value as an object with fields, or null
   * @param value anything JSON can hold
   */
  private fieldsOf(value: unknown): Fields | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return null
    }

    return value as Fields
  }
}
