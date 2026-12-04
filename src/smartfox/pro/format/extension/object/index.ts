import type { ObjectRecord, ObjectValue } from '../../../object/index.ts'
import { ObjectReply } from '../../../packet/extension/object/reply/index.ts'
import { ObjectRequest } from '../../../packet/extension/object/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import { ObjectEntry } from '../../entry/object/index.ts'

/**
 * The XML flavour of extension messages
 * @class
 */
export class ObjectFormat {
  /**
   * Reads and writes the dataObj inside the body
   */
  private readonly entry: ObjectEntry

  /**
   * Sets up the dataObj reader
   */
  public constructor() {
    this.entry = new ObjectEntry()
  }

  /**
   * A client's xtReq message
   * @param body the message body
   */
  public readRequest(body: XmlReader): ObjectRequest {
    const wrapper = this.entry.decode(body.text())
    const name = wrapper['name']
    const command = wrapper['cmd']

    return ObjectRequest.of(
      typeof name === 'string' ? name : '',
      typeof command === 'string' ? command : '',
      body.integer('r', -1),
      this.containerOf(wrapper['param']),
    )
  }

  /**
   * A server's xtRes message
   * @param body the message body
   */
  public readReply(body: XmlReader): ObjectReply {
    return ObjectReply.of(body.integer('r', -1), this.entry.decode(body.text()))
  }

  /**
   * Writes a client's message
   * @param packet what to send
   * @param writer an empty writer
   */
  public writeRequest(packet: ObjectRequest, writer: XmlWriter): void {
    const wrapper: ObjectRecord = {
      name: packet.extension,
      cmd: packet.command,
      param: packet.data,
    }

    writer
      .open('msg')
      .attribute('t', 'xt')
      .open('body')
      .attribute('action', 'xtReq')
      .attribute('r', packet.room)
      .cdata(this.entry.encode(wrapper))
  }

  /**
   * Writes a server's message
   * @param packet what to send
   * @param writer an empty writer
   */
  public writeReply(packet: ObjectReply, writer: XmlWriter): void {
    writer
      .open('msg')
      .attribute('t', 'xt')
      .open('body')
      .attribute('action', 'xtRes')
      .attribute('r', packet.room)
      .attribute('id', 0)
      .cdata(this.entry.encode(packet.data))
  }

  /**
   * A decoded value as parameters, empty if it's a plain value
   * @param value what sat under the param key
   */
  private containerOf(
    value: ObjectValue | undefined,
  ): ObjectRecord | ObjectValue[] {
    return typeof value === 'object' && value !== null ? value : {}
  }
}
