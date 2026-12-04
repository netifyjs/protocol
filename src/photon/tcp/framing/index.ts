import { Delivery, type DeliveryMode, Frame } from '../../frame/index.ts'

/**
 * The header TCP puts in front of every message
 * @class
 */
export class TcpFraming {
  /**
   * First byte of a framed message
   */
  public static readonly MAGIC: number = 0xfb

  /**
   * First byte of a ping and of its answer
   */
  public static readonly PING: number = 0xf0

  /**
   * Bytes in front of the message
   */
  public static readonly HEADER: number = 7

  /**
   * Smallest frame a client can read
   */
  public static readonly SHORTEST: number = 9

  /**
   * Longest frame a stock server takes or sends
   */
  public static readonly defaultLimit: number = 512_000

  /**
   * Longest frame in bytes, header included
   */
  public readonly limit: number

  /**
   * @param limit longest frame in bytes, header included
   */
  public constructor(limit: number = TcpFraming.defaultLimit) {
    if (!Number.isInteger(limit) || limit < TcpFraming.SHORTEST) {
      throw new RangeError('Frame limit is invalid')
    }

    this.limit = limit
  }

  /**
   * The delivery mode a header byte stands for
   * @param mode byte six of the header
   */
  public static delivery(mode: number): DeliveryMode {
    switch (mode) {
      case Delivery.UNRELIABLE:
      case Delivery.UNSEQUENCED:
      case Delivery.RELIABLE_UNSEQUENCED:
        return mode
      default:
        return Delivery.RELIABLE
    }
  }

  /**
   * What's wrong with a frame of this length, or null
   * @param size the length field
   */
  public refusal(size: number): string | null {
    if (size < TcpFraming.SHORTEST) return 'Frame is too short'
    if (size > this.limit) return 'Frame is too large'

    return null
  }

  /**
   * A message with its header in front
   * @param frame the message
   */
  public encode(frame: Frame): Uint8Array {
    const size = TcpFraming.HEADER + frame.payload.length
    const reason = this.refusal(size)
    if (reason !== null) throw new RangeError(reason)

    const bytes = new Uint8Array(size)
    this.write(frame, bytes, 0)

    return bytes
  }

  /**
   * Writes a message with its header in front into bytes that have room
   * @param frame the message
   * @param target where it goes
   * @param offset where it starts in the target
   */
  public write(frame: Frame, target: Uint8Array, offset: number): void {
    const size = TcpFraming.HEADER + frame.payload.length

    target[offset] = TcpFraming.MAGIC
    target[offset + 1] = size >>> 24
    target[offset + 2] = size >>> 16
    target[offset + 3] = size >>> 8
    target[offset + 4] = size
    target[offset + 5] = frame.channel
    target[offset + 6] = frame.delivery
    target.set(frame.payload, offset + TcpFraming.HEADER)
  }

  /**
   * The message inside a whole frame
   * @param bytes the frame, header first
   */
  public decode(bytes: Uint8Array): Frame {
    const size =
      bytes.length < TcpFraming.HEADER
        ? 0
        : new DataView(bytes.buffer, bytes.byteOffset).getUint32(1)
    if (bytes[0] !== TcpFraming.MAGIC || size !== bytes.length) {
      throw new RangeError('Frame is malformed')
    }

    const reason = this.refusal(size)
    if (reason !== null) throw new RangeError(reason)

    return Frame.of(
      bytes.slice(TcpFraming.HEADER),
      TcpFraming.delivery(bytes[6] ?? Delivery.RELIABLE),
      bytes[5],
    )
  }
}
