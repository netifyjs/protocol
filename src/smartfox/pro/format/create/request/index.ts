import type { PacketType } from '../../../../../dispatch/route/index.ts'
import { CreateRoomRequest } from '../../../packet/create/request/index.ts'
import type { XmlReader, XmlWriter } from '../../../xml/index.ts'
import type { SystemFormat } from '../../system/index.ts'
import { VariableEntries } from '../../entry/variables/index.ts'

/**
 * The createRoom message
 * @class
 */
export class CreateRoomRequestFormat implements SystemFormat<CreateRoomRequest> {
  /**
   * The action name in the body element
   */
  public readonly action: string = 'createRoom'

  /**
   * Packet class this format is for
   */
  public readonly type: PacketType<CreateRoomRequest> = CreateRoomRequest

  /**
   * Reads and writes the room's starting variables
   */
  private readonly variables: VariableEntries = new VariableEntries()

  /**
   * Reads everything the client wants in the room
   * @param body the message body
   */
  public read(body: XmlReader): CreateRoomRequest {
    const room = body.child('room')
    const count = room.child('uCnt')
    const extension = room.child('xt')

    return CreateRoomRequest.of(body.integer('r', -1), {
      name: room.child('name').text(),
      password: room.child('pwd').text(),
      maxUsers: Number(room.child('max').text()),
      maxSpectators: room.integer('spec', 0),
      game: room.flag('gam'),
      exit: room.flag('exit'),
      spectator: room.flag('jas'),
      count: count.missing ? null : count.text() === '1',
      extension: extension.missing
        ? null
        : { name: extension.attribute('n'), script: extension.attribute('s') },
      variables: this.variables.readRoom(room.child('vars')),
    })
  }

  /**
   * Writes the room element
   * @param packet what to send
   * @param body the open body element
   */
  public write(packet: CreateRoomRequest, body: XmlWriter): void {
    const settings = packet.settings

    body
      .attribute('r', packet.from)
      .open('room')
      .attribute('tmp', true)
      .attribute('gam', settings.game)
      .attribute('spec', settings.maxSpectators)
      .attribute('exit', settings.exit)
      .attribute('jas', settings.spectator)
      .open('name')
      .cdata(settings.name)
      .close()
      .open('pwd')
      .cdata(settings.password)
      .close()
      .open('max')
      .text(String(settings.maxUsers))
      .close()
    if (settings.count !== null) {
      body
        .open('uCnt')
        .text(settings.count ? '1' : '0')
        .close()
    }

    if (settings.extension !== null) {
      body
        .open('xt')
        .attribute('n', settings.extension.name)
        .attribute('s', settings.extension.script)
        .close()
    }

    this.variables.writeRoom(settings.variables, true, body)
    body.close()
  }
}
