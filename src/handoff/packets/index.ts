import { Field } from '../../field/builder/index.ts'
import { Packet } from '../../packet/index.ts'

/**
 * A handoff token from ShardLink
 */
const token = Field.string({ min: 1, max: 64, prefix: 1 })

/**
 * The server sending a player to another shard
 * @class
 */
export class Move extends Packet.of({
  host: Field.string({ max: 253, prefix: 1 }),
  port: Field.uint16(),
  token,
}) {}

/**
 * A player handing their token to the shard they were sent to
 * @class
 */
export class Arrive extends Packet.of({ token }) {}
