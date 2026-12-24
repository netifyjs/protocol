import { Packet } from '../../packet/index.ts'

/**
 * Says a client won't be back
 * @class
 */
export class Leave extends Packet.of({}) {}
