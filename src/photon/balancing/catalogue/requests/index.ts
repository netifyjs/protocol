import { AuthenticateRequestFormat } from '../../format/authenticate/request/index.ts'
import type { BalancingFormat } from '../../format/contract/index.ts'
import { FindFriendsRequestFormat } from '../../format/friends/request/index.ts'
import { CreateGameRequestFormat } from '../../format/game/create/request/index.ts'
import { DebugGameRequestFormat } from '../../format/game/debug/request/index.ts'
import { JoinGameRequestFormat } from '../../format/game/join/request/index.ts'
import { GetGameListRequestFormat } from '../../format/game/list/request/index.ts'
import { JoinRandomGameRequestFormat } from '../../format/game/random/request/index.ts'
import { ChangeGroupsRequestFormat } from '../../format/groups/request/index.ts'
import { LeaveRequestFormat } from '../../format/leave/request/index.ts'
import { JoinLobbyRequestFormat } from '../../format/lobby/join/request/index.ts'
import { LeaveLobbyRequestFormat } from '../../format/lobby/leave/request/index.ts'
import { GetLobbyStatsRequestFormat } from '../../format/lobby/stats/request/index.ts'
import { AuthenticateOnceRequestFormat } from '../../format/once/request/index.ts'
import { PingRequestFormat } from '../../format/ping/request/index.ts'
import { GetPropertiesRequestFormat } from '../../format/properties/get/request/index.ts'
import { SetPropertiesRequestFormat } from '../../format/properties/set/request/index.ts'
import { RaiseEventRequestFormat } from '../../format/raise/request/index.ts'
import { GetRegionsRequestFormat } from '../../format/regions/request/index.ts'
import { WebRpcRequestFormat } from '../../format/rpc/request/index.ts'
import { ServerSettingsRequestFormat } from '../../format/settings/request/index.ts'
import { ServerRole, type ServerRoleId } from '../../role/index.ts'

/**
 * Every request a client can send to one kind of server
 * @class
 */
export class RequestCatalogue {
  /**
   * Which kind of server the formats are for
   */
  private readonly role: ServerRoleId

  /**
   * @param role which kind of server the formats are for
   */
  public constructor(role: ServerRoleId) {
    this.role = role
  }

  /**
   * A fresh format for each request
   */
  public formats(): BalancingFormat[] {
    switch (this.role) {
      case ServerRole.NAME:
        return this.name()
      case ServerRole.MASTER:
        return this.master()
      case ServerRole.GAME:
        return this.game()
    }
  }

  /**
   * What a Name Server deals in
   */
  private name(): BalancingFormat[] {
    return [
      new AuthenticateRequestFormat(this.role),
      new AuthenticateOnceRequestFormat(),
      new GetRegionsRequestFormat(),
    ]
  }

  /**
   * What a Master deals in
   */
  private master(): BalancingFormat[] {
    return [
      new AuthenticateRequestFormat(this.role),
      new JoinLobbyRequestFormat(),
      new LeaveLobbyRequestFormat(),
      new GetLobbyStatsRequestFormat(),
      new CreateGameRequestFormat(),
      new JoinGameRequestFormat(),
      new JoinRandomGameRequestFormat(),
      new GetGameListRequestFormat(),
      new DebugGameRequestFormat(),
      new FindFriendsRequestFormat(),
      new WebRpcRequestFormat(),
      new ServerSettingsRequestFormat(),
    ]
  }

  /**
   * What a Game Server deals in
   */
  private game(): BalancingFormat[] {
    return [
      new AuthenticateRequestFormat(this.role),
      new CreateGameRequestFormat(),
      new JoinGameRequestFormat(),
      new DebugGameRequestFormat(),
      new WebRpcRequestFormat(),
      new LeaveRequestFormat(),
      new RaiseEventRequestFormat(),
      new SetPropertiesRequestFormat(),
      new GetPropertiesRequestFormat(),
      new ChangeGroupsRequestFormat(),
      new PingRequestFormat(),
    ]
  }
}
