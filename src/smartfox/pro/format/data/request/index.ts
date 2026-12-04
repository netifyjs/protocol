import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { DataObjectRequest } from '../../../packet/data/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'
import { ObjectEntry } from '../../entry/object/index.ts'

/**
 * The asObj message
 * @class
 */
export class DataObjectRequestFormat implements SystemFormat<DataObjectRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'asObj'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<DataObjectRequest> = DataObjectRequest

  /**
   * Reads and writes the dataObj XML
   */
  private readonly entry: ObjectEntry = new ObjectEntry()

  /**
   * Reads the object out of the body
   * @param body the message body
   */
  public read(body: XmlReader): DataObjectRequest {
    return DataObjectRequest.of(
      body.integer('r', -1),
      this.entry.decode(body.text()),
    )
  }

  /**
   * Writes the object into the body
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: DataObjectRequest, body: XmlWriter): void {
    body.attribute('r', packet.room).cdata(this.entry.encode(packet.data))
  }
}
