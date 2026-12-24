import type { ResumeData } from '../log/index.ts'
import type { LaneMode } from '../mode/index.ts'

/**
 * What a flow needs from a connection
 */
export type ResumePort = {
  /**
   * Whether packets can go out
   */
  readonly isOpen: boolean

  /**
   * Lane for built-in packets
   */
  readonly control: number

  /**
   * How packets on a lane are kept track of
   * @param lane lane number
   */
  modeOf(lane: number): LaneMode

  /**
   * Turns a packet into what goes on the wire
   * @param packet outbound packet
   */
  encode(packet: object): ResumeData

  /**
   * Reads one packet
   * @param bytes encoded packet
   */
  decode(bytes: Uint8Array): object

  /**
   * Sends an encoded packet
   * @param lane lane number
   * @param data encoded packet
   */
  transmit(lane: number, data: ResumeData): void
}
