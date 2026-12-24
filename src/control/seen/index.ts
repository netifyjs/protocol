import { Field } from '../../field/builder/index.ts'
import { Packet } from '../../packet/index.ts'

/**
 * State frames a client has
 * @class
 */
export class Seen extends Packet.of({
  /**
   * Epoch the frames belong to
   */
  epoch: Field.varuint(),
  /**
   * Highest frame number
   */
  newest: Field.varuint(),
  /**
   * A bit for each frame before it
   */
  before: Field.bytes({ max: 32, prefix: 1 }),
}) {}
