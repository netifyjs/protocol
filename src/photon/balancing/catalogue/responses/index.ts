import { AuthenticateResponseFormat } from '../../format/authenticate/response/index.ts'
import type { BalancingFormat } from '../../format/contract/index.ts'
import { FindFriendsResponseFormat } from '../../format/friends/response/index.ts'
import { CreateGameResponseFormat } from '../../format/game/create/response/index.ts'
import { DebugGameResponseFormat } from '../../format/game/debug/response/index.ts'
import { JoinGameResponseFormat } from '../../format/game/join/response/index.ts'
import { GetGameListResponseFormat } from '../../format/game/list/response/index.ts'
import { JoinRandomGameResponseFormat } from '../../format/game/random/response/index.ts'
import { ChangeGroupsResponseFormat } from '../../format/groups/response/index.ts'
import { LeaveResponseFormat } from '../../format/leave/response/index.ts'
import { JoinLobbyResponseFormat } from '../../format/lobby/join/response/index.ts'
import { LeaveLobbyResponseFormat } from '../../format/lobby/leave/response/index.ts'
import { GetLobbyStatsResponseFormat } from '../../format/lobby/stats/response/index.ts'
import { AuthenticateOnceResponseFormat } from '../../format/once/response/index.ts'
import { PingResponseFormat } from '../../format/ping/response/index.ts'
import { GetPropertiesResponseFormat } from '../../format/properties/get/response/index.ts'
import { SetPropertiesResponseFormat } from '../../format/properties/set/response/index.ts'
import { RaiseEventResponseFormat } from '../../format/raise/response/index.ts'
import { GetRegionsResponseFormat } from '../../format/regions/response/index.ts'
import { WebRpcResponseFormat } from '../../format/rpc/response/index.ts'
import { ServerSettingsResponseFormat } from '../../format/settings/response/index.ts'
import { ServerRole, type ServerRoleId } from '../../role/index.ts'

/**
 * Every response one kind of server can send
 * @class
 */
export class ResponseCatalogue {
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
   * A fresh format for each response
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
      new AuthenticateResponseFormat(),
      new AuthenticateOnceResponseFormat(),
      new GetRegionsResponseFormat(),
    ]
  }

  /**
   * What a Master deals in
   */
  private master(): BalancingFormat[] {
    return [
      new AuthenticateResponseFormat(),
      new AuthenticateOnceResponseFormat(),
      new JoinLobbyResponseFormat(),
      new LeaveLobbyResponseFormat(),
      new GetLobbyStatsResponseFormat(),
      new CreateGameResponseFormat(this.role),
      new JoinGameResponseFormat(this.role),
      new JoinRandomGameResponseFormat(),
      new GetGameListResponseFormat(),
      new DebugGameResponseFormat(),
      new FindFriendsResponseFormat(),
      new WebRpcResponseFormat(),
      new ServerSettingsResponseFormat(),
    ]
  }

  /**
   * What a Game Server deals in
   */
  private game(): BalancingFormat[] {
    return [
      new AuthenticateResponseFormat(),
      new AuthenticateOnceResponseFormat(),
      new CreateGameResponseFormat(this.role),
      new JoinGameResponseFormat(this.role),
      new DebugGameResponseFormat(),
      new WebRpcResponseFormat(),
      new LeaveResponseFormat(),
      new RaiseEventResponseFormat(),
      new SetPropertiesResponseFormat(),
      new GetPropertiesResponseFormat(),
      new ChangeGroupsResponseFormat(),
      new PingResponseFormat(),
    ]
  }
}
