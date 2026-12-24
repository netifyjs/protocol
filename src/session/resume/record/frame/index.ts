import { Field } from '../../../../field/builder/index.ts'
import { Packet } from '../../../../packet/index.ts'

/**
 * A packet the client may have missed
 * @class
 */
export class FrameRecord extends Packet.of({
  /**
   * Lane it went out on
   */
  lane: Field.varuint(),
  /**
   * Number on that lane
   */
  number: Field.varuint(),
  /**
   * Whether it was text
   */
  text: Field.boolean(),
  /**
   * What was sent
   */
  body: Field.bytes({ prefix: 4 }),
}) {}
