import type { ClientLink, LinkEvents } from '../../../client/link/index.ts'
import type { ResumeData } from '../../../session/resume/log/index.ts'
import type { LaneMode } from '../../../session/resume/mode/index.ts'
import type { BrowserWire } from '../../terms/wire/index.ts'
import { PayloadDecoder } from '../payload/index.ts'
import type { BrowserSocket } from '../socket/index.ts'

/**
 * Close event from a WebSocket
 */
export type BrowserCloseEvent = {
  /**
   * WebSocket close status code
   */
  readonly code?: number

  /**
   * WebSocket close reason text
   */
  readonly reason?: string
}

/**
 * Message event from a WebSocket
 */
export type BrowserMessageEvent = {
  /**
   * Inbound message payload
   */
  readonly data: unknown
}

/**
 * Client link over a standard WebSocket
 * @class
 */
export class SocketLink implements ClientLink {
  /**
   * Lane for built-in packets
   */
  public readonly control: number

  /**
   * Always null, a WebSocket never loses packets
   */
  public readonly loose: number | null

  /**
   * Value of readyState on an open socket
   */
  private static readonly openState: number = 1

  /**
   * How far a code moves to land in the private range
   */
  private static readonly shift: number = 3000

  /**
   * Turns packets into messages
   */
  private readonly protocol: BrowserWire

  /**
   * Socket underneath
   */
  private readonly socket: BrowserSocket

  /**
   * Where to report
   */
  private readonly events: LinkEvents

  /**
   * @param protocol turns packets into messages
   * @param socket freshly created socket
   * @param events where to report
   */
  public constructor(
    protocol: BrowserWire,
    socket: BrowserSocket,
    events: LinkEvents,
  ) {
    this.control = 0
    this.loose = null
    this.protocol = protocol
    this.socket = socket
    this.events = events

    this.listen()
  }

  /**
   * Whether packets can go out
   */
  public get isOpen(): boolean {
    return this.socket.readyState === SocketLink.openState
  }

  /**
   * Encodes a packet and sends it
   * @param packet outbound packet
   */
  public send(packet: object): void {
    this.socket.send(this.protocol.encode(packet))
  }

  /**
   * WebSockets keep everything in order
   */
  public modeOf(): LaneMode {
    return 'counted'
  }

  /**
   * WebSockets have one lane
   */
  public laneOf(): number {
    return 0
  }

  /**
   * Turns a packet into what goes on the wire
   * @param packet outbound packet
   */
  public encode(packet: object): ResumeData {
    return this.protocol.encode(packet)
  }

  /**
   * Reads one packet
   * @param bytes encoded packet
   */
  public decode(bytes: Uint8Array): object {
    return this.protocol.decode(bytes)
  }

  /**
   * Sends an encoded packet
   * @param _lane lane number
   * @param data encoded packet
   */
  public transmit(_lane: number, data: ResumeData): void {
    this.socket.send(data)
  }

  /**
   * Nothing to do on a WebSocket
   */
  public settle(): void {
    return
  }

  /**
   * Starts the closing handshake with a code pages can send
   * @param code WebSocket close code
   * @param reason text for the server
   */
  public close(code?: number, reason?: string): void {
    this.hangUp(code, reason)
  }

  /**
   * Closes and stops listening
   * @param code WebSocket close code
   * @param reason text for the server
   */
  public abandon(code?: number, reason?: string): void {
    this.socket.onopen = null
    this.socket.onmessage = null
    this.socket.onerror = null
    this.socket.onclose = null

    try {
      this.hangUp(code, reason)
    } catch (error) {
      this.socket.close()
      throw error
    }
  }

  /**
   * Moves a code pages can't send to the private range
   * @param code WebSocket close code
   */
  private static allowed(code?: number): number | undefined {
    if (code === undefined || code <= 1000 || code >= 2000) return code

    return code + SocketLink.shift
  }

  /**
   * Closes the socket with whatever was given
   * @param code WebSocket close code
   * @param reason text for the server
   */
  private hangUp(code?: number, reason?: string): void {
    const allowed = SocketLink.allowed(code)
    if (allowed === undefined) this.socket.close()
    else if (reason === undefined) this.socket.close(allowed)
    else this.socket.close(allowed, reason)
  }

  /**
   * Hooks up the socket callbacks
   */
  private listen(): void {
    this.socket.binaryType = 'arraybuffer'
    this.socket.onopen = (): void => {
      this.events.opened(this)
    }

    this.socket.onmessage = (event: BrowserMessageEvent): void => {
      this.read(event.data)
    }

    this.socket.onerror = (): void => {
      this.events.failed(this, new Error('WebSocket error'))
    }

    this.socket.onclose = (event: BrowserCloseEvent): void => {
      this.events.closed(this, event.code ?? 1005, event.reason ?? '')
    }
  }

  /**
   * Decodes one message
   * @param raw payload as the socket gave it
   */
  private read(raw: unknown): void {
    let packet: object
    try {
      packet = PayloadDecoder.decode(this.protocol, raw)
    } catch (cause) {
      this.events.garbled(
        this,
        cause instanceof Error
          ? cause
          : new Error('Decoding failed', { cause }),
        0,
      )
      return
    }

    this.events.received(this, packet, 0)
  }
}
