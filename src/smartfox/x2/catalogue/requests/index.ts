import type { X2Format } from '../../format/contract/index.ts'
import { AddBuddyRequestFormat } from '../../format/buddy/add/request/index.ts'
import { BlockBuddyRequestFormat } from '../../format/buddy/block/request/index.ts'
import { InitBuddyListRequestFormat } from '../../format/buddy/init/request/index.ts'
import { GoOnlineRequestFormat } from '../../format/buddy/online/request/index.ts'
import { RemoveBuddyRequestFormat } from '../../format/buddy/remove/request/index.ts'
import { SetBuddyVariablesRequestFormat } from '../../format/buddy/variables/request/index.ts'
import { ClusterInviteUsersRequestFormat } from '../../format/cluster/invite/request/index.ts'
import { ClusterJoinOrCreateRequestFormat } from '../../format/cluster/join/request/index.ts'
import { ManualDisconnectionRequestFormat } from '../../format/disconnect/request/index.ts'
import { ExtensionRequestFormat } from '../../format/extension/request/index.ts'
import { FindRoomsRequestFormat } from '../../format/find/rooms/request/index.ts'
import { FindUsersRequestFormat } from '../../format/find/users/request/index.ts'
import { CreateSFSGameRequestFormat } from '../../format/game/create/request/index.ts'
import { InviteUsersRequestFormat } from '../../format/game/invite/request/index.ts'
import { JoinRoomInvitationRequestFormat } from '../../format/game/join/request/index.ts'
import { QuickJoinGameRequestFormat } from '../../format/game/quick/request/index.ts'
import { InvitationReplyRequestFormat } from '../../format/game/reply/request/index.ts'
import { SubscribeRoomGroupRequestFormat } from '../../format/group/subscribe/request/index.ts'
import { UnsubscribeRoomGroupRequestFormat } from '../../format/group/unsubscribe/request/index.ts'
import { HandshakeRequestFormat } from '../../format/handshake/request/index.ts'
import { LoginRequestFormat } from '../../format/login/request/index.ts'
import { LogoutRequestFormat } from '../../format/logout/request/index.ts'
import { GenericMessageRequestFormat } from '../../format/message/request/index.ts'
import { SetUserPositionRequestFormat } from '../../format/mmo/position/request/index.ts'
import { BanUserRequestFormat } from '../../format/moderation/ban/request/index.ts'
import { KickUserRequestFormat } from '../../format/moderation/kick/request/index.ts'
import { PingPongRequestFormat } from '../../format/ping/request/index.ts'
import { ChangeRoomCapacityRequestFormat } from '../../format/room/capacity/request/index.ts'
import { CreateRoomRequestFormat } from '../../format/room/create/request/index.ts'
import { JoinRoomRequestFormat } from '../../format/room/join/request/index.ts'
import { LeaveRoomRequestFormat } from '../../format/room/leave/request/index.ts'
import { ChangeRoomPasswordRequestFormat } from '../../format/room/password/request/index.ts'
import { QuickJoinOrCreateRoomRequestFormat } from '../../format/room/quick/request/index.ts'
import { ChangeRoomNameRequestFormat } from '../../format/room/rename/request/index.ts'
import { SetRoomVariablesRequestFormat } from '../../format/room/variables/request/index.ts'
import { SpectatorToPlayerRequestFormat } from '../../format/seat/player/request/index.ts'
import { PlayerToSpectatorRequestFormat } from '../../format/seat/spectator/request/index.ts'
import { SetUserVariablesRequestFormat } from '../../format/user/variables/request/index.ts'

/**
 * Every request a client can send
 * @class
 */
export class RequestCatalogue {
  /**
   * A fresh format for each request
   */
  public formats(): X2Format[] {
    return [
      new AddBuddyRequestFormat(),
      new BlockBuddyRequestFormat(),
      new InitBuddyListRequestFormat(),
      new GoOnlineRequestFormat(),
      new RemoveBuddyRequestFormat(),
      new SetBuddyVariablesRequestFormat(),
      new ClusterInviteUsersRequestFormat(),
      new ClusterJoinOrCreateRequestFormat(),
      new ManualDisconnectionRequestFormat(),
      new ExtensionRequestFormat(),
      new FindRoomsRequestFormat(),
      new FindUsersRequestFormat(),
      new CreateSFSGameRequestFormat(),
      new InviteUsersRequestFormat(),
      new JoinRoomInvitationRequestFormat(),
      new QuickJoinGameRequestFormat(),
      new InvitationReplyRequestFormat(),
      new SubscribeRoomGroupRequestFormat(),
      new UnsubscribeRoomGroupRequestFormat(),
      new HandshakeRequestFormat(),
      new LoginRequestFormat(),
      new LogoutRequestFormat(),
      new GenericMessageRequestFormat(),
      new SetUserPositionRequestFormat(),
      new BanUserRequestFormat(),
      new KickUserRequestFormat(),
      new PingPongRequestFormat(),
      new ChangeRoomCapacityRequestFormat(),
      new CreateRoomRequestFormat(),
      new JoinRoomRequestFormat(),
      new LeaveRoomRequestFormat(),
      new ChangeRoomPasswordRequestFormat(),
      new QuickJoinOrCreateRoomRequestFormat(),
      new ChangeRoomNameRequestFormat(),
      new SetRoomVariablesRequestFormat(),
      new SpectatorToPlayerRequestFormat(),
      new PlayerToSpectatorRequestFormat(),
      new SetUserVariablesRequestFormat(),
    ]
  }
}
