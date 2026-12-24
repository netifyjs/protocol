import { Field } from '../../field/builder/index.ts'
import { Packet } from '../../packet/index.ts'

/**
 * Entity changes for one viewer
 * @class
 */
export class State extends Packet.of({
  /**
   * Stamp and packed changes
   */
  body: Field.bytes({ prefix: 0 }),
}) {}
