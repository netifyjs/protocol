import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { EventCode } from '../../../code/event/index.ts'
import { ParameterCode } from '../../../code/parameter/index.ts'
import { AuthEvent } from '../../../packet/event/auth/index.ts'
import {
  type BalancingFormat,
  MessageKind,
  type MessageKindId,
} from '../../contract/index.ts'
import type { ParameterReader } from '../../reader/index.ts'
import type { ParameterWriter } from '../../writer/index.ts'

/**
 * A renewed token
 * @class
 */
export class AuthEventFormat implements BalancingFormat<AuthEvent> {
  /**
   * Always an event
   */
  public readonly kind: MessageKindId = MessageKind.EVENT

  /**
   * Event code servers send
   */
  public readonly code: number = EventCode.AUTH_EVENT

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<AuthEvent> = AuthEvent

  /**
   * Reads the token
   * @param reader the event's parameters
   */
  public read(reader: ParameterReader): AuthEvent {
    return AuthEvent.of(reader.value(ParameterCode.TOKEN))
  }

  /**
   * Writes the token
   * @param packet what to send
   * @param writer the event's parameters
   */
  public write(packet: AuthEvent, writer: ParameterWriter): void {
    writer.value(ParameterCode.TOKEN, packet.token)
  }
}
