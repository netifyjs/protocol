import { Field } from '../../../../field/builder/index.ts'
import { Packet } from '../../../../packet/index.ts'

/**
 * How far one lane got
 * @class
 */
export class LaneRecord extends Packet.of({
  /**
   * The lane
   */
  lane: Field.varuint(),
  /**
   * Packets sent
   */
  sent: Field.varuint(),
  /**
   * Newest one the client has
   */
  acked: Field.varuint(),
  /**
   * Newest one that's no longer kept
   */
  dropped: Field.varuint(),
  /**
   * Packets received in a row
   */
  received: Field.varuint(),
  /**
   * Received ahead of a gap
   */
  ahead: Field.list<number>(Field.varuint(), { max: 1024, prefix: 2 }),
}) {}
