import { Leave, Resume, type Resumed } from '../../control/index.ts'
import { ResumeFlow } from '../../session/resume/flow/index.ts'
import type { ResumeLimits } from '../../session/resume/limits/index.ts'
import { ResumeLog } from '../../session/resume/log/index.ts'
import type { ClientLink } from '../link/index.ts'

/**
 * How a client's try at resuming went
 */
export type ResumeOutcome = 'fresh' | 'returned' | 'lost' | 'broken'

/**
 * Client side of a session that survives dropped connections
 * @class
 */
export class ClientResume {
  /**
   * How much to keep
   */
  private readonly limits: ResumeLimits

  /**
   * Packets of the current session
   */
  private flow: ResumeFlow<ClientLink>

  /**
   * Token to come back with, or empty
   */
  private token: string

  /**
   * @param limits how much to keep
   */
  public constructor(limits: ResumeLimits) {
    this.limits = limits
    this.flow = new ResumeFlow<ClientLink>(new ResumeLog(limits))
    this.token = ''
  }

  /**
   * Whether there's a session to go back to
   */
  public get isOpen(): boolean {
    return this.token !== ''
  }

  /**
   * Whether the session waits for a connection
   */
  public get isDropped(): boolean {
    return this.isOpen && !this.flow.isAttached
  }

  /**
   * Makes sure a session works on a connection
   * @param link new connection
   */
  public check(link: ClientLink): void {
    ResumeFlow.check(link)
  }

  /**
   * Asks the server for a session
   * @param link new connection
   */
  public begin(link: ClientLink): void {
    this.check(link)

    const marks = this.isOpen ? this.flow.log.marks() : []
    link.transmit(
      link.control,
      link.encode(Resume.of({ token: this.token, marks })),
    )
  }

  /**
   * Takes the session the server gave
   * @param link new connection
   * @param reply the server's answer
   */
  public settle(link: ClientLink, reply: Resumed): ResumeOutcome {
    if (reply.token === '') return 'broken'
    if (reply.known) return this.pickUp(link, reply)

    const lost = this.isOpen
    this.flow = new ResumeFlow<ClientLink>(new ResumeLog(this.limits))
    this.flow.attach(link)
    this.token = reply.token
    return lost ? 'lost' : 'fresh'
  }

  /**
   * Sends a packet, or keeps it for the next connection
   * @param packet outbound packet
   */
  public send(packet: object): void {
    const { flow } = this
    const { port } = flow
    const data = port.encode(packet)
    if (!flow.isAttached && !flow.log.hasRoom(data.length)) {
      throw new Error('Too many packets are waiting')
    }

    flow.deliver(port.laneOf(packet), data)
  }

  /**
   * Sends a packet on a lane of its own
   * @param lane lane number
   * @param packet packet to send
   */
  public sendOn(lane: number, packet: object): void {
    this.flow.deliver(lane, this.flow.port.encode(packet))
  }

  /**
   * Counts and unwraps a packet, or null if that's all there was to it
   * @param lane lane it came in on
   * @param packet decoded packet
   */
  public receive(lane: number, packet: object): object | null {
    return this.flow.receive(lane, packet)
  }

  /**
   * Counts a packet nobody could read
   * @param lane lane it came in on
   */
  public skip(lane: number): boolean {
    return this.flow.skip(lane)
  }

  /**
   * Notes that the connection is gone
   */
  public detach(): void {
    this.flow.detach()
  }

  /**
   * Tells the server not to wait
   */
  public leave(): void {
    this.flow.speak(Leave.of({}))
  }

  /**
   * Gives the session up
   */
  public forget(): void {
    this.token = ''
    this.flow = new ResumeFlow<ClientLink>(new ResumeLog(this.limits))
  }

  /**
   * Goes on with the session on a new connection
   * @param link new connection
   * @param reply the server's answer
   */
  private pickUp(link: ClientLink, reply: Resumed): ResumeOutcome {
    if (!this.isOpen || !this.flow.log.covers(reply.marks)) return 'broken'

    const missing = this.flow.missing(reply.marks)
    this.token = reply.token
    this.flow.attach(link)
    for (const frame of missing) link.transmit(frame.lane, frame.data)

    return 'returned'
  }
}
