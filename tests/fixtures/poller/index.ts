import type { PacketType } from '../../../src/index.ts'
import {
  BlueBox,
  HandshakeRequest,
  HandshakeResponse,
  SmartFox2X,
} from '../../../src/smartfox/x2/index.ts'
import { Visitor } from '../visitor/index.ts'

/**
 * A 2X client that tunnels through BlueBox
 * @class
 */
export class Poller {
  /**
   * Session id the server gave out
   */
  public readonly id: string

  /**
   * Packets nobody asked for yet
   */
  private readonly packets: object[]

  /**
   * Frames the requests
   */
  private readonly protocol: SmartFox2X

  /**
   * Bytes of a frame that hasn't all arrived
   */
  private pending: Uint8Array

  /**
   * @param id session id the server gave out
   */
  private constructor(id: string) {
    this.id = id
    this.packets = []
    this.protocol = SmartFox2X.client()
    this.pending = new Uint8Array(0)
  }

  /**
   * Posts one command to a web port and reads the answer
   * @param port where a web port listens
   * @param command what BlueBox should do
   */
  public static async post(port: number, command: string): Promise<string> {
    const response = await fetch(
      `http://127.0.0.1:${String(port)}${BlueBox.path}`,
      {
        /**
         * Forms are posted
         */
        method: 'POST',
        /**
         * One form field
         */
        body: new URLSearchParams({ [BlueBox.field]: command }),
        /**
         * A new connection each time
         */
        keepalive: false,
      },
    )

    return response.text()
  }

  /**
   * Opens a session and shakes hands
   * @param port web port the session starts on
   * @param other web port the handshake goes through
   */
  public static async connect(port: number, other: number): Promise<Poller> {
    const [, id = ''] = (await Poller.post(port, 'null|connect|null')).split(
      '|',
    )
    const poller = new Poller(id)

    await poller.send(other, HandshakeRequest.of('1.7.5', 'test'))
    await poller.next<HandshakeResponse>(other, HandshakeResponse)

    return poller
  }

  /**
   * Sends a packet
   * @param port web port to post to
   * @param packet what to send
   */
  public async send(port: number, packet: object): Promise<void> {
    const bytes = this.protocol.encode(packet)
    if (bytes === null) throw new Error('Packet is unknown')

    await Poller.post(
      port,
      `${this.id}|data|${Buffer.from(bytes).toString('base64')}`,
    )
  }

  /**
   * Polls for the next packet of a type
   * @param port web port to poll
   * @param type packet class to wait for
   */
  public async next<P>(port: number, type: PacketType<P>): Promise<P> {
    for (;;) {
      const index = this.packets.findIndex(
        (packet: object): boolean => packet.constructor === type,
      )
      if (index !== -1) return this.packets.splice(index, 1)[0] as P

      const answer = await Poller.post(port, `${this.id}|poll|null`)
      if (answer === BlueBox.lost) throw new Error('Session is gone')
      if (answer === BlueBox.idle) continue

      this.take(Buffer.from(answer.split('|')[1] ?? '', 'base64'))
    }
  }

  /**
   * Ends the session
   * @param port web port to post to
   */
  public async quit(port: number): Promise<void> {
    await Poller.post(port, `${this.id}|disconnect|null`)
  }

  /**
   * Splits polled bytes into packets
   * @param bytes what a poll returned
   */
  private take(bytes: Uint8Array): void {
    let rest = Buffer.concat([this.pending, bytes])

    for (;;) {
      const size = 3 + (((rest[1] ?? 0) << 8) | (rest[2] ?? 0))
      if (rest.length < 3 || rest.length < size) break

      this.packets.push(Visitor.open(rest.subarray(0, size)))
      rest = rest.subarray(size)
    }

    this.pending = rest
  }
}
