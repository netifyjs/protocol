import { Field } from '../../../../field/builder/index.ts'
import { Packet } from '../../../../packet/index.ts'

/**
 * The server turning a client away, with the versions it does speak
 * @class
 */
export class Refused extends Packet.of({
  reason: Field.string({ max: 64, prefix: 1 }),
  oldest: Field.uint16(),
  newest: Field.uint16(),
}) {}
