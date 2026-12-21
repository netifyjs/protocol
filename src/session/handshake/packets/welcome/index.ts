import { Field } from '../../../../field/builder/index.ts'
import { Packet } from '../../../../packet/index.ts'
import { features } from '../features/index.ts'

/**
 * The server letting a client in on one version
 * @class
 */
export class Welcome extends Packet.of({
  version: Field.uint16(),
  features,
}) {}
