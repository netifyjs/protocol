import { Field } from '../../../../field/builder/index.ts'
import { Packet } from '../../../../packet/index.ts'

/**
 * Internal envelope carrying an RPC request and its correlation id
 * @class
 */
export class RpcRequest extends Packet.of({
  id: Field.uint32(),
  body: Field.bytes({ prefix: 4 }),
}) {}
