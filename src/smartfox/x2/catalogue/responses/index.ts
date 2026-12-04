import { AddBuddyResponseFormat } from '../../format/buddy/add/response/index.ts'
import { BlockBuddyResponseFormat } from '../../format/buddy/block/response/index.ts'
import { InitBuddyListResponseFormat } from '../../format/buddy/init/response/index.ts'
import { GoOnlineResponseFormat } from '../../format/buddy/online/response/index.ts'
import { RemoveBuddyResponseFormat } from '../../format/buddy/remove/response/index.ts'
import { SetBuddyVariablesResponseFormat } from '../../format/buddy/variables/response/index.ts'
import { GameServerConnectionRequiredFormat } from '../../format/cluster/connection/response/index.ts'
import { LoadBalancerErrorFormat } from '../../format/cluster/error/response/index.ts'
import type { X2Format } from '../../format/contract/index.ts'
import { UserCountChangeEventFormat } from '../../format/event/count/index.ts'
import { ClientDisconnectionEventFormat } from '../../format/event/disconnection/index.ts'
import { UserEnterRoomEventFormat } from '../../format/event/enter/index.ts'
import { UserExitRoomEventFormat } from '../../format/event/exit/index.ts'
import { SetMMOItemVariablesEventFormat } from '../../format/event/item/index.ts'
import { RoomLostEventFormat } from '../../format/event/lost/room/index.ts'
import { UserLostEventFormat } from '../../format/event/lost/user/index.ts'
import { ReconnectionFailureEventFormat } from '../../format/event/reconnection/index.ts'
import { ExtensionResponseFormat } from '../../format/extension/response/index.ts'
import { FindRoomsResponseFormat } from '../../format/find/rooms/response/index.ts'
import { FindUsersResponseFormat } from '../../format/find/users/response/index.ts'
import { InvitationEventFormat } from '../../format/game/invite/response/index.ts'
import { QuickJoinGameResponseFormat } from '../../format/game/quick/response/index.ts'
import { InvitationReplyResponseFormat } from '../../format/game/reply/response/index.ts'
import { SubscribeRoomGroupResponseFormat } from '../../format/group/subscribe/response/index.ts'
import { UnsubscribeRoomGroupResponseFormat } from '../../format/group/unsubscribe/response/index.ts'
import { HandshakeResponseFormat } from '../../format/handshake/response/index.ts'
import { LoginResponseFormat } from '../../format/login/response/index.ts'
import { LogoutResponseFormat } from '../../format/logout/response/index.ts'
import { GenericMessageResponseFormat } from '../../format/message/response/index.ts'
import { SetUserPositionResponseFormat } from '../../format/mmo/position/response/index.ts'
import { PingPongResponseFormat } from '../../format/ping/response/index.ts'
import { ChangeRoomCapacityResponseFormat } from '../../format/room/capacity/response/index.ts'
import { CreateRoomResponseFormat } from '../../format/room/create/response/index.ts'
import { JoinRoomResponseFormat } from '../../format/room/join/response/index.ts'
import { ChangeRoomPasswordResponseFormat } from '../../format/room/password/response/index.ts'
import { ChangeRoomNameResponseFormat } from '../../format/room/rename/response/index.ts'
import { SetRoomVariablesResponseFormat } from '../../format/room/variables/response/index.ts'
import { SpectatorToPlayerResponseFormat } from '../../format/seat/player/response/index.ts'
import { PlayerToSpectatorResponseFormat } from '../../format/seat/spectator/response/index.ts'
import { SetUserVariablesResponseFormat } from '../../format/user/variables/response/index.ts'

/**
 * Every response and event a SmartFoxServer 2X server sends
 * @class
 */
export class ResponseCatalogue {
  /**
   * A fresh format for each message, in id order
   */
  public formats(): X2Format[] {
    return [
      new HandshakeResponseFormat(),
      new LoginResponseFormat(),
      new LogoutResponseFormat(),
      new JoinRoomResponseFormat(),
      new CreateRoomResponseFormat(),
      new GenericMessageResponseFormat(),
      new ChangeRoomNameResponseFormat(),
      new ChangeRoomPasswordResponseFormat(),
      new SetRoomVariablesResponseFormat(),
      new SetUserVariablesResponseFormat(),
      new SubscribeRoomGroupResponseFormat(),
      new UnsubscribeRoomGroupResponseFormat(),
      new SpectatorToPlayerResponseFormat(),
      new PlayerToSpectatorResponseFormat(),
      new ChangeRoomCapacityResponseFormat(),
      new FindRoomsResponseFormat(),
      new FindUsersResponseFormat(),
      new PingPongResponseFormat(),
      new SetUserPositionResponseFormat(),
      new InitBuddyListResponseFormat(),
      new AddBuddyResponseFormat(),
      new BlockBuddyResponseFormat(),
      new RemoveBuddyResponseFormat(),
      new SetBuddyVariablesResponseFormat(),
      new GoOnlineResponseFormat(),
      new InvitationEventFormat(),
      new InvitationReplyResponseFormat(),
      new QuickJoinGameResponseFormat(),
      new GameServerConnectionRequiredFormat(),
      new UserEnterRoomEventFormat(),
      new UserCountChangeEventFormat(),
      new UserLostEventFormat(),
      new RoomLostEventFormat(),
      new UserExitRoomEventFormat(),
      new ClientDisconnectionEventFormat(),
      new ReconnectionFailureEventFormat(),
      new SetMMOItemVariablesEventFormat(),
      new LoadBalancerErrorFormat(),
      new ExtensionResponseFormat(),
    ]
  }
}
