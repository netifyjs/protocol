import { Packet } from '../../../../packet/index.ts'
import { token } from '../token/index.ts'

/**
 * A player handing their token to the shard they were sent to
 * @class
 */
export class Arrive extends Packet.of({ token }) {}
