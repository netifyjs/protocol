import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { DataObjectGroupRequest } from '../../../packet/data/group/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'
import { ObjectEntry } from '../../entry/object/index.ts'

/**
 * The asObjG message
 * @class
 */
export class DataObjectGroupRequestFormat implements SystemFormat<DataObjectGroupRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'asObjG'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<DataObjectGroupRequest> =
    DataObjectGroupRequest

  /**
   * Reads and writes the dataObj XML
   */
  private readonly entry: ObjectEntry = new ObjectEntry()

  /**
   * Key the recipients travel under
   */
  private readonly key: string = '_$$_'

  /**
   * Reads the object and pulls the recipients out of it
   * @param body the message body
   */
  public read(body: XmlReader): DataObjectGroupRequest {
    const data = this.entry.decode(body.text())
    const list = data[this.key]
    const recipients: number[] = []
    Reflect.deleteProperty(data, this.key)

    if (typeof list === 'string' && list.length > 0) {
      for (const id of list.split(',')) {
        recipients.push(Number(id))
      }
    }

    return DataObjectGroupRequest.of(body.integer('r', -1), data, recipients)
  }

  /**
   * Writes the object with the recipients tucked in
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: DataObjectGroupRequest, body: XmlWriter): void {
    const data = { ...packet.data, [this.key]: packet.recipients.join(',') }

    body.attribute('r', packet.room).cdata(this.entry.encode(data))
  }
}
