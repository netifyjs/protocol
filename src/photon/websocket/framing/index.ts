/**
 * The length prefix the JavaScript SDK puts on every text payload
 * @class
 */
export class TextFraming {
  /**
   * Stands either side of the length
   */
  public static readonly MARKER: string = '~m~'

  /**
   * A payload with its length in front
   * @param payload text counted in UTF-16 code units
   */
  public encode(payload: string): string {
    const length = String(payload.length)

    return `${TextFraming.MARKER}${length}${TextFraming.MARKER}${payload}`
  }

  /**
   * Every payload in one text message
   * @param message one or more frames back to back
   */
  public decode(message: string): string[] {
    const text = message.replaceAll('\0', '')
    const head = /~m~(\d+)~m~/y
    const payloads: string[] = []

    let offset = 0
    while (offset < text.length) {
      head.lastIndex = offset
      const match = head.exec(text)
      const end = head.lastIndex + Number(match?.[1])
      if (match === null || end > text.length) {
        throw new RangeError('Frame is malformed')
      }

      payloads.push(text.slice(head.lastIndex, end))
      offset = end
    }

    return payloads
  }
}
