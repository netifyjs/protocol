import { Field } from '../../field/builder/index.ts'
import { Packet } from '../../packet/index.ts'

/**
 * How far one lane got
 * @class
 */
export class LaneMark extends Packet.of({
  /**
   * Lane number
   */
  lane: Field.uint8(),
  /**
   * Packets received without a gap
   */
  received: Field.varuint(),
  /**
   * Packets received past a gap
   */
  ahead: Field.list<number>(Field.varuint(), { max: 1024, prefix: 2 }),
}) {}
