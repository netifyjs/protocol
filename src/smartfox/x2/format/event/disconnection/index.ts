import type { PacketType } from '../../../../../dispatch/route/index.ts'
import type { SfsObject } from '../../../data/object/index.ts'
import {
  ClientDisconnectionEvent,
  DisconnectionReason,
} from '../../../packet/event/disconnection/index.ts'
import { Controller, type X2Format } from '../../contract/index.ts'

/**
 * Tells a client the server is about to drop it
 * @class
 */
export class ClientDisconnectionEventFormat implements X2Format<ClientDisconnectionEvent> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Id both clients have hard-coded
   */
  public readonly action: number = 1005

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ClientDisconnectionEvent> =
    ClientDisconnectionEvent

  /**
   * Reads the reason
   * @param params the message's parameters
   */
  public read(params: SfsObject): ClientDisconnectionEvent {
    return ClientDisconnectionEvent.of(
      params.getNumber('dr') ?? DisconnectionReason.UNKNOWN,
    )
  }

  /**
   * Writes the reason
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: ClientDisconnectionEvent, params: SfsObject): void {
    params.putByte('dr', packet.reason)
  }
}
