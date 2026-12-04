import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { UserVariablesRequest } from '../../../../packet/variables/user/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import { VariableEntries } from '../../../entry/variables/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The setUvars message
 * @class
 */
export class UserVariablesRequestFormat implements SystemFormat<UserVariablesRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'setUvars'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<UserVariablesRequest> = UserVariablesRequest

  /**
   * Reads and writes the vars element
   */
  private readonly variables: VariableEntries = new VariableEntries()

  /**
   * Reads the variables being set
   * @param body the message body
   */
  public read(body: XmlReader): UserVariablesRequest {
    return UserVariablesRequest.of(
      body.integer('r', -1),
      this.variables.read(body.child('vars')),
    )
  }

  /**
   * Writes the vars element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: UserVariablesRequest, body: XmlWriter): void {
    body.attribute('r', packet.room)
    this.variables.write(packet.variables, body)
  }
}
