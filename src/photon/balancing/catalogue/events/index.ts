import type { BalancingFormat } from '../../format/contract/index.ts'
import { AuthEventFormat } from '../../format/event/auth/index.ts'
import { AzureNodeInfoEventFormat } from '../../format/event/azure/index.ts'
import { CustomEventFormat } from '../../format/event/custom/index.ts'
import { DisconnectEventFormat } from '../../format/event/disconnect/index.ts'
import { ErrorInfoEventFormat } from '../../format/event/error/index.ts'
import { JoinEventFormat } from '../../format/event/join/index.ts'
import { LeaveEventFormat } from '../../format/event/leave/index.ts'
import { GameListEventFormat } from '../../format/event/list/index.ts'
import { MatchEventFormat } from '../../format/event/match/index.ts'
import { GameServerOfflineEventFormat } from '../../format/event/offline/index.ts'
import { PropertiesChangedEventFormat } from '../../format/event/properties/index.ts'
import { CacheSlicePurgedEventFormat } from '../../format/event/purged/index.ts'
import { QueueStateEventFormat } from '../../format/event/queue/index.ts'
import { CacheSliceChangedEventFormat } from '../../format/event/slice/index.ts'
import { AppStatsEventFormat } from '../../format/event/stats/app/index.ts'
import { LobbyStatsEventFormat } from '../../format/event/stats/lobby/index.ts'
import { GameListUpdateEventFormat } from '../../format/event/update/index.ts'
import { ServerRole, type ServerRoleId } from '../../role/index.ts'

/**
 * Every event one kind of server can send
 * @class
 */
export class EventCatalogue {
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
   * A fresh format for each event, the custom one last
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
    return [new CustomEventFormat()]
  }

  /**
   * What a Master deals in
   */
  private master(): BalancingFormat[] {
    return [
      new AuthEventFormat(),
      new GameListEventFormat(),
      new GameListUpdateEventFormat(),
      new QueueStateEventFormat(),
      new MatchEventFormat(),
      new AppStatsEventFormat(),
      new GameServerOfflineEventFormat(),
      new LobbyStatsEventFormat(),
      new AzureNodeInfoEventFormat(),
      new CustomEventFormat(),
    ]
  }

  /**
   * What a Game Server deals in
   */
  private game(): BalancingFormat[] {
    return [
      new JoinEventFormat(),
      new LeaveEventFormat(),
      new PropertiesChangedEventFormat(),
      new DisconnectEventFormat(),
      new ErrorInfoEventFormat(),
      new CacheSliceChangedEventFormat(),
      new CacheSlicePurgedEventFormat(),
      new AuthEventFormat(),
      new CustomEventFormat(),
    ]
  }
}
