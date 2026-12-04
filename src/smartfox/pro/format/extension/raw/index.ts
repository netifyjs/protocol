import { RawReply } from '../../../packet/extension/raw/reply/index.ts'
import { RawRequest } from '../../../packet/extension/raw/request/index.ts'

/**
 * The separator delimited messages games use for frequent traffic
 * @class
 */
export class RawFormat {
  /**
   * The character between fields, a percent sign unless a game changed it
   */
  private readonly separator: string

  /**
   * @param separator the character between fields
   */
  public constructor(separator: string) {
    this.separator = separator
  }

  /**
   * A client's message, or null if fields are missing
   * @param text the whole message
   */
  public readRequest(text: string): RawRequest | null {
    const fields = this.split(text)
    const [handler, extension, command, room] = fields
    if (
      handler !== 'xt' ||
      extension === undefined ||
      command === undefined ||
      room === undefined
    ) {
      return null
    }

    return RawRequest.of(extension, command, Number(room), fields.slice(4))
  }

  /**
   * A server's message, or null if it isn't for the extension handler
   * @param text the whole message
   */
  public readReply(text: string): RawReply | null {
    const fields = this.split(text)
    if (fields[0] !== 'xt') return null

    return RawReply.of(fields.slice(1))
  }

  /**
   * The text of a client's message
   * @param packet what to send
   */
  public writeRequest(packet: RawRequest): string {
    const separator = this.separator
    let text = `${separator}xt${separator}${packet.extension}${separator}${packet.command}${separator}${String(packet.room)}${separator}`

    for (const parameter of packet.parameters) {
      text += parameter + separator
    }

    return text
  }

  /**
   * The text of a server's message
   * @param packet what to send
   */
  public writeReply(packet: RawReply): string {
    const separator = this.separator
    let text = `${separator}xt${separator}`

    for (const value of packet.values) {
      text += value + separator
    }

    return text
  }

  /**
   * How many bytes a server's message takes as ASCII with its zero byte, or -1
   * @param packet what to send
   */
  public replySize(packet: RawReply): number {
    if (this.separator.charCodeAt(0) > 127) return -1

    let size = 5
    for (const value of packet.values) {
      size += value.length + 1
    }

    return size
  }

  /**
   * Writes a server's message with its zero byte into bytes with room and says how many it took, or -1
   * @param packet what to send
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public writeBytes(
    packet: RawReply,
    target: Uint8Array,
    offset: number,
  ): number {
    const mark = this.separator.charCodeAt(0)

    target[offset] = mark
    target[offset + 1] = 120
    target[offset + 2] = 116
    target[offset + 3] = mark

    let at = offset + 4
    for (const value of packet.values) {
      for (let index = 0; index < value.length; index++) {
        const code = value.charCodeAt(index)
        if (code > 127) return -1
        target[at++] = code
      }

      target[at++] = mark
    }

    target[at] = 0

    return at + 1 - offset
  }

  /**
   * The fields between the first and last separator
   * @param text the whole message
   */
  private split(text: string): string[] {
    const end = text.endsWith(this.separator) ? text.length - 1 : text.length

    return text.substring(1, end).split(this.separator)
  }
}
