import { Field } from '../../../../field/builder/index.ts'
import { Packet } from '../../../../packet/index.ts'
import { token } from '../token/index.ts'

/**
 * The server sending a player to another shard
 * @class
 */
export class Move extends Packet.of({
  host: Field.string({ max: 253, prefix: 1 }),
  port: Field.uint16(),
  token,
}) {}
