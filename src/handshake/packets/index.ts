import { Field } from '../../field/builder/index.ts'
import { Packet } from '../../packet/index.ts'

/**
 * Feature names a handshake carries
 */
const features = Field.list<string>(
  Field.string({ min: 1, max: 32, pattern: /[a-z0-9_.-]+/, prefix: 1 }),
  { max: 32, prefix: 1 },
)

/**
 * The client's opening packet, with the versions and features it speaks
 * @class
 */
export class Hello extends Packet.of({
  newest: Field.uint16(),
  oldest: Field.uint16(),
  features,
}) {}

/**
 * The server letting a client in on one version
 * @class
 */
export class Welcome extends Packet.of({
  version: Field.uint16(),
  features,
}) {}

/**
 * The server turning a client away, with the versions it does speak
 * @class
 */
export class Refused extends Packet.of({
  reason: Field.string({ max: 64, prefix: 1 }),
  oldest: Field.uint16(),
  newest: Field.uint16(),
}) {}
