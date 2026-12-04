import { TcpFraming } from '../framing/index.ts'

/**
 * A server's answer to a ping
 * @class
 */
export class TcpPong {
  /**
   * Bytes on the wire
   */
  public static readonly SIZE: number = 9

  /**
   * Milliseconds on the server's clock
   */
  public readonly serverTime: number

  /**
   * The time the ping carried
   */
  public readonly clientTime: number

  /**
   * @param serverTime milliseconds on the server's clock
   * @param clientTime the time the ping carried
   */
  private constructor(serverTime: number, clientTime: number) {
    this.serverTime = serverTime
    this.clientTime = clientTime
  }

  /**
   * An answer echoing a ping's time
   * @param serverTime milliseconds on the server's clock
   * @param clientTime the time the ping carried
   */
  public static of(serverTime: number, clientTime: number): TcpPong {
    return new TcpPong(serverTime, clientTime)
  }

  /**
   * The nine bytes that go on the wire
   */
  public encode(): Uint8Array {
    const bytes = new Uint8Array(TcpPong.SIZE)
    const view = new DataView(bytes.buffer)
    bytes[0] = TcpFraming.PING
    view.setInt32(1, this.serverTime)
    view.setInt32(5, this.clientTime)

    return bytes
  }
}
