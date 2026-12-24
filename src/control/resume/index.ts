import { Field } from '../../field/builder/index.ts'
import { Packet } from '../../packet/index.ts'
import { LaneMark } from '../mark/index.ts'

/**
 * Asks for the session behind a token
 * @class
 */
export class Resume extends Packet.of({
  /**
   * Token of the session, or empty for a new one
   */
  token: Field.string({ max: 64, prefix: 1 }),
  /**
   * What the client has already
   */
  marks: Field.list<LaneMark>(Field.packet<LaneMark>(LaneMark), {
    max: 32,
    prefix: 1,
  }),
}) {}
