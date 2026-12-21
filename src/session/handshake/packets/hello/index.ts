import { Field } from '../../../../field/builder/index.ts'
import { Packet } from '../../../../packet/index.ts'
import { features } from '../features/index.ts'

/**
 * The client's opening packet, with the versions and features it speaks
 * @class
 */
export class Hello extends Packet.of({
  newest: Field.uint16(),
  oldest: Field.uint16(),
  features,
}) {}
