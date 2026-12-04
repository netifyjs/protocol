import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { DataObject } from '../../../packet/data/message/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'
import { ObjectEntry } from '../../entry/object/index.ts'

/**
 * The dataObj message
 * @class
 */
export class DataObjectFormat implements SystemFormat<DataObject> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'dataObj'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<DataObject> = DataObject

  /**
   * Reads and writes the dataObj XML
   */
  private readonly entry: ObjectEntry = new ObjectEntry()

  /**
   * Reads who sent the object and what it holds
   * @param body the message body
   */
  public read(body: XmlReader): DataObject {
    return DataObject.of(
      body.integer('r', -1),
      body.child('user').integer('id', -1),
      this.entry.decode(body.child('dataObj').text()),
    )
  }

  /**
   * Writes the sender and the wrapped object
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: DataObject, body: XmlWriter): void {
    body
      .attribute('r', packet.room)
      .open('user')
      .attribute('id', packet.user)
      .close()
      .open('dataObj')
      .cdata(this.entry.encode(packet.data))
      .close()
  }
}
