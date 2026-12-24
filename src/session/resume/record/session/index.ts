import { Field } from '../../../../field/builder/index.ts'
import { Packet } from '../../../../packet/index.ts'
import { FrameRecord } from '../frame/index.ts'
import { LaneRecord } from '../lane/index.ts'

/**
 * A session between two servers
 * @class
 */
export class SessionRecord extends Packet.of({
  /**
   * How packets were framed
   */
  framing: Field.string({ max: 16, prefix: 1 }),
  /**
   * Protocol version agreed on
   */
  version: Field.varuint().optional(),
  /**
   * Features agreed on, in order
   */
  features: Field.list<string>(Field.string({ prefix: 1 }), { prefix: 1 }),
  /**
   * Newest input that was applied
   */
  turn: Field.varuint(),
  /**
   * Views of a world so far
   */
  views: Field.varuint(),
  /**
   * Number of the last request to the client
   */
  call: Field.uint32(),
  /**
   * What the app kept, as JSON
   */
  data: Field.string({ prefix: 4 }),
  /**
   * How far each lane got
   */
  lanes: Field.list<LaneRecord>(Field.packet<LaneRecord>(LaneRecord), {
    prefix: 2,
  }),
  /**
   * Packets the client may have missed
   */
  frames: Field.list<FrameRecord>(Field.packet<FrameRecord>(FrameRecord), {
    prefix: 4,
  }),
}) {}
