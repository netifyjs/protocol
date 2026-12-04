import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { RoomVariablesUpdate } from '../../../../packet/variables/room/update/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import { VariableEntries } from '../../../entry/variables/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The rVarsUpdate message
 * @class
 */
export class RoomVariablesUpdateFormat implements SystemFormat<RoomVariablesUpdate> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'rVarsUpdate'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RoomVariablesUpdate> = RoomVariablesUpdate

  /**
   * Reads and writes the vars element
   */
  private readonly variables: VariableEntries = new VariableEntries()

  /**
   * Reads who changed the room and how
   * @param body the message body
   */
  public read(body: XmlReader): RoomVariablesUpdate {
    return RoomVariablesUpdate.of(
      body.integer('r', -1),
      body.child('user').integer('id', -1),
      this.variables.read(body.child('vars')),
    )
  }

  /**
   * Writes the user and the vars element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RoomVariablesUpdate, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('user')
      .attribute('id', packet.user)
      .close()
    this.variables.write(packet.variables, body)
  }
}
