import type { PacketType } from '../../../../../../dispatch/route/index.ts'
import { SfsObject } from '../../../../data/object/index.ts'
import { MatchExpression } from '../../../../entity/match/index.ts'
import type {
  GameSettings,
  RoomSettings,
} from '../../../../entity/settings/index.ts'
import { CreateRoomRequest } from '../../../../packet/room/create/request/index.ts'
import { CreateRoomRequestFormat } from '../../../../format/room/create/request/index.ts'
import { ClusterJoinOrCreateRequest } from '../../../../packet/cluster/join/request/index.ts'
import { Controller, type X2Format } from '../../../contract/index.ts'

/**
 * A cluster join or create from a client
 * @class
 */
export class ClusterJoinOrCreateRequestFormat implements X2Format<ClusterJoinOrCreateRequest> {
  /**
   * Always the system controller
   */
  public readonly controller: number = Controller.SYSTEM

  /**
   * Request id clients send
   */
  public readonly action: number = 500

  /**
   * Packet class it reads and writes
   */
  public readonly type: PacketType<ClusterJoinOrCreateRequest> =
    ClusterJoinOrCreateRequest

  /**
   * Handles the nested room to create
   */
  private readonly create: CreateRoomRequestFormat =
    new CreateRoomRequestFormat()

  /**
   * Reads the search and the fallback room
   * @param params the message's parameters
   */
  public read(params: SfsObject): ClusterJoinOrCreateRequest {
    const expression = params.getSfsArray('me')
    const settings = params.getSfsObject('rs')

    return ClusterJoinOrCreateRequest.of(
      expression === null ? null : MatchExpression.fromArray(expression),
      params.getUtfStringArray('gl'),
      settings === null ? null : this.create.read(settings).settings,
    )
  }

  /**
   * Writes whichever of the search and the fallback room are set
   * @param packet what to send
   * @param params the message's parameters
   */
  public write(packet: ClusterJoinOrCreateRequest, params: SfsObject): void {
    if (packet.expression !== null) {
      params.putSfsArray('me', packet.expression.toArray())
    }

    if (packet.groups !== null && packet.groups.length > 0) {
      params.putUtfStringArray('gl', packet.groups)
    }

    if (packet.settings !== null) {
      params.putSfsObject('rs', this.room(packet.settings))
    }
  }

  /**
   * The fallback room as a nested create
   * @param settings room to create if nothing matches
   */
  private room(settings: RoomSettings): SfsObject {
    const room = SfsObject.of()

    this.create.write(CreateRoomRequest.of(settings), room)
    if (settings.game !== null) this.game(settings.game, room)

    return room
  }

  /**
   * Writes the keys a cluster game adds
   * @param game what to send
   * @param room the nested create
   */
  private game(game: GameSettings, room: SfsObject): void {
    room
      .putBool('gip', game.isPublic)
      .putShort('gmp', game.minPlayersToStartGame)
      .putShort('gie', game.invitationExpiryTime)
      .putBool('gns', game.notifyGameStarted)

    if (game.invitedPlayers.length > 0) {
      room.putIntArray('ginp', game.invitedPlayers)
    }

    if (game.invitationParams !== null) {
      room.putSfsObject('ip', game.invitationParams)
    }
  }
}
