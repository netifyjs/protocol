import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { RoomVariablesRequest } from '../../../../packet/variables/room/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import { VariableEntries } from '../../../entry/variables/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The setRvars message
 * @class
 */
export class RoomVariablesRequestFormat implements SystemFormat<RoomVariablesRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'setRvars'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<RoomVariablesRequest> = RoomVariablesRequest

  /**
   * Reads and writes the vars element
   */
  private readonly variables: VariableEntries = new VariableEntries()

  /**
   * Reads the variables and their flags
   * @param body the message body
   */
  public read(body: XmlReader): RoomVariablesRequest {
    const vars = body.child('vars')

    return RoomVariablesRequest.of(
      body.integer('r', -1),
      this.variables.readRoom(vars),
      vars.attribute('so') !== '0',
    )
  }

  /**
   * Writes the vars element with flags
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: RoomVariablesRequest, body: XmlWriter): void {
    body.attribute('r', packet.room)
    this.variables.writeRoom(packet.variables, packet.owned, body)
  }
}
