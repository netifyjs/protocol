import type { Session } from '../../client/index.ts'
import type { ResumeData } from '../log/index.ts'
import type { ResumePort } from '../port/index.ts'
import type { SharedPayload } from '../shared/index.ts'

/**
 * Server side connection a session can sit on
 */
export type ResumeSeat = ResumePort & {
  /**
   * How packets are framed
   */
  readonly framing: string

  /**
   * Encodes a packet for this connection
   * @param packet packet to send, or null
   * @param bytes the packet already encoded, or null
   */
  pack(packet: unknown, bytes: Uint8Array | null): ResumeData

  /**
   * Takes the shared encoding that fits
   * @param payload packet for many sessions
   */
  share(payload: SharedPayload): ResumeData

  /**
   * Lane a packet goes out on
   * @param packet packet to send, or null
   * @param data the encoded packet
   */
  laneOf(packet: unknown, data: ResumeData): number

  /**
   * Sends several encoded packets at once
   * @param lanes lane of each packet
   * @param list encoded packets
   */
  transmitMany(lanes: readonly number[], list: readonly ResumeData[]): void

  /**
   * Stops reads
   */
  pause(): void

  /**
   * Lets reads go on
   */
  resume(): void

  /**
   * Remembers whose connection it is
   * @param session session that sits here now
   */
  claim(session: Session): void

  /**
   * Hangs up
   */
  close(): void
}
