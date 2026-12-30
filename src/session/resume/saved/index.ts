import { DecoderError } from '@netifyjs/netify'

import { type LaneState, type ResumeFrame, ResumeLog } from '../log/index.ts'
import { FrameRecord } from '../record/frame/index.ts'
import { LaneRecord } from '../record/lane/index.ts'
import type { SessionRecord } from '../record/session/index.ts'

/**
 * Packet log that moves from one server to the next
 * @class
 */
export class SavedLog extends ResumeLog {
  /**
   * Packs text packets
   */
  private static readonly encoder: TextEncoder = new TextEncoder()

  /**
   * Reads them back
   */
  private static readonly decoder: TextDecoder = new TextDecoder()

  /**
   * How far each lane got
   */
  public laneRecords(): LaneRecord[] {
    return [...this.lanes].map(([lane, state]: [number, LaneState]) =>
      LaneRecord.of({
        lane,
        sent: state.sent,
        acked: state.acked,
        dropped: state.dropped,
        received: state.received,
        ahead: [...(state.ahead ?? [])],
      }),
    )
  }

  /**
   * Packets the client may have missed
   */
  public frameRecords(): FrameRecord[] {
    return this.missing([]).map((frame: ResumeFrame): FrameRecord => {
      const { lane, number, data } = frame
      const text = typeof data === 'string'
      const body = text ? SavedLog.encoder.encode(data) : data
      return FrameRecord.of({ lane, number, text, body })
    })
  }

  /**
   * Carries on from where the earlier server was
   * @param record the session it kept
   */
  public load(record: SessionRecord): void {
    const reason = SavedLog.refusal(record)
    if (reason !== null) throw new DecoderError(reason)

    for (const entry of record.lanes) {
      this.lanes.set(entry.lane, {
        sent: entry.sent,
        acked: entry.acked,
        dropped: entry.dropped,
        cut: entry.sent,
        received: entry.received,
        ahead: new Set<number>(entry.ahead),
      })
    }

    for (const { lane, number, text, body } of record.frames) {
      const data = text ? SavedLog.decoder.decode(body) : body
      this.frames.push({ lane, number, data })
      this.bytes += data.length
    }
  }

  /**
   * What's wrong with a kept session, or null
   * @param record the session
   */
  private static refusal(record: SessionRecord): string | null {
    const sent = new Map<number, number>()
    for (const lane of record.lanes) {
      if (Math.max(lane.acked, lane.dropped) > lane.sent) {
        return 'Lane is ahead of itself'
      }

      sent.set(lane.lane, lane.sent)
    }

    return record.frames.some(
      ({ lane, number }: FrameRecord): boolean =>
        number > (sent.get(lane) ?? 0),
    )
      ? 'Packet was never sent'
      : null
  }
}
