import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { BlockBuddyRequest } from '../../../../packet/buddy/block/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A buddy block from a client
 * @class
 */
export class BlockBuddyRequestFormat implements X2Format<BlockBuddyRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 202

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<BlockBuddyRequest> = BlockBuddyRequest

  /**
   * Reads the name and the flag
   * @param params the message's parameters
   */
  public read(params: SfsObject): BlockBuddyRequest {
    return BlockBuddyRequest.of(
      params.getUtfString('bn') ?? '',
      params.getBool('bs') ?? false,
    )
  }

  /**
   * Writes the name and the flag
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: BlockBuddyRequest, params: SfsObject): void {
    params.putUtfString('bn', packet.name).putBool('bs', packet.blocked)
  }
}
