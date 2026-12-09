import { Field } from '../../field/builder/index.ts'
import { Packet } from '../../packet/index.ts'

/**
 * Internal envelope carrying an RPC request and its correlation id
 * @class
 */
export class RpcRequest extends Packet.of({
  id: Field.uint32(),
  body: Field.bytes({ prefix: 4 }),
}) {}

/**
 * Internal envelope carrying an RPC reply or error for a request id
 * @class
 */
export class RpcReply extends Packet.of({
  id: Field.uint32(),
  ok: Field.boolean(),
  body: Field.bytes({ prefix: 4 }),
  error: Field.string({ max: 256, prefix: 2 }),
}) {}
