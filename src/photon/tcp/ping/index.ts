import { TcpFraming } from '../framing/index.ts'

/**
 * The ping a client sends between frames
 * @class
 */
export class TcpPing {
  /**
   * Bytes on the wire
   */
  public static readonly SIZE: number = 5

  /**
   * Milliseconds on the client's own clock
   */
  public readonly clientTime: number

  /**
   * @param clientTime milliseconds on the client's own clock
   */
  private constructor(clientTime: number) {
    this.clientTime = clientTime
  }

  /**
   * A ping stamped with the client's time
   * @param clientTime milliseconds on the client's own clock
   */
  public static of(clientTime: number): TcpPing {
    return new TcpPing(clientTime)
  }

  /**
   * The five bytes that go on the wire
   */
  public encode(): Uint8Array {
    const bytes = new Uint8Array(TcpPing.SIZE)
    bytes[0] = TcpFraming.PING
    new DataView(bytes.buffer).setInt32(1, this.clientTime)

    return bytes
  }
}
