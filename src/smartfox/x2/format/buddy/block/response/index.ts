import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../../data/object/index.ts'
import { Buddy } from '../../../../entity/buddy/index.ts'
import { BlockBuddyResponse } from '../../../../packet/buddy/block/response/index.ts'
import { SfsError } from '../../../../packet/error/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A buddy that was blocked or unblocked, or why not
 * @class
 */
export class BlockBuddyResponseFormat implements X2Format<BlockBuddyResponse> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Same id as the request
   */
  public readonly action: number = 202

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<BlockBuddyResponse> = BlockBuddyResponse

  /**
   * Reads the name, the new state and any full buddy data, or the error
   * @param params the message's parameters
   */
  public read(params: SfsObject): BlockBuddyResponse {
    const error = SfsError.read(params)
    if (error !== null) return BlockBuddyResponse.failure(error)

    const data = params.getSfsArray('bd')
    const buddy = data === null ? null : Buddy.fromArray(data)

    return BlockBuddyResponse.success(
      params.getUtfString('bn') ?? buddy?.name ?? '',
      params.getBool('bs') ?? buddy?.blocked ?? false,
      buddy,
    )
  }

  /**
   * Writes the name, the new state and any full buddy data, or the error
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: BlockBuddyResponse, params: SfsObject): void {
    if (packet.error !== null) {
      packet.error.write(params)
      return
    }

    params.putUtfString('bn', packet.name).putBool('bs', packet.blocked)
    if (packet.buddy !== null) params.putSfsArray('bd', packet.buddy.toArray())
  }
}
