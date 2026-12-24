import { Field } from '../../field/builder/index.ts'
import { Packet } from '../../packet/index.ts'
import { LaneMark } from '../mark/index.ts'

/**
 * Lets the other end forget what arrived
 * @class
 */
export class Ack extends Packet.of({
  /**
   * Whether an answer is wanted
   */
  ping: Field.boolean(),
  /**
   * What arrived so far
   */
  marks: Field.list<LaneMark>(Field.packet<LaneMark>(LaneMark), {
    max: 32,
    prefix: 1,
  }),
}) {}
