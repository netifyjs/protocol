import { Field } from '../../field/builder/index.ts'
import { Packet } from '../../packet/index.ts'

/**
 * Numbers a packet on a lane without order
 * @class
 */
export class Kept extends Packet.of({
  /**
   * Which packet on the lane it is
   */
  number: Field.varuint(),
  /**
   * The encoded packet
   */
  body: Field.bytes({ prefix: 4 }),
}) {}
