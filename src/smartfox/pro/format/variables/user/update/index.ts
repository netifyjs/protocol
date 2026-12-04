import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { UserVariablesUpdate } from '../../../../packet/variables/user/update/index.ts'
import type { XmlReader, XmlWriter } from '../../../../xml/index.ts'
import { VariableEntries } from '../../../entry/variables/index.ts'
import type { SystemFormat } from '../../../system/index.ts'

/**
 * The uVarsUpdate message
 * @class
 */
export class UserVariablesUpdateFormat implements SystemFormat<UserVariablesUpdate> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'uVarsUpdate'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<UserVariablesUpdate> = UserVariablesUpdate

  /**
   * Reads and writes the vars element
   */
  private readonly variables: VariableEntries = new VariableEntries()

  /**
   * Reads whose variables changed and how
   * @param body the message body
   */
  public read(body: XmlReader): UserVariablesUpdate {
    return UserVariablesUpdate.of(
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
  public write(packet: UserVariablesUpdate, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('user')
      .attribute('id', packet.user)
      .close()
    this.variables.write(packet.variables, body)
  }
}
