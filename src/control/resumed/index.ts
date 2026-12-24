import { Field } from '../../field/builder/index.ts'
import { Packet } from '../../packet/index.ts'
import { LaneMark } from '../mark/index.ts'

/**
 * Tells the client which session it's on
 * @class
 */
export class Resumed extends Packet.of({
  /**
   * Token to come back with, or empty
   */
  token: Field.string({ max: 64, prefix: 1 }),
  /**
   * Whether it's the session asked for
   */
  known: Field.boolean(),
  /**
   * What the server has already
   */
  marks: Field.list<LaneMark>(Field.packet<LaneMark>(LaneMark), {
    max: 32,
    prefix: 1,
  }),
}) {}
