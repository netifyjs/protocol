import { BuddyAddedFormat } from '../format/buddy/add/notice/index.ts'
import { AddBuddyRequestFormat } from '../format/buddy/add/request/index.ts'
import { BlockBuddyRequestFormat } from '../format/buddy/block/index.ts'
import { ClearBuddiesRequestFormat } from '../format/buddy/clear/index.ts'
import { BuddyListFormat } from '../format/buddy/list/index.ts'
import { LoadBuddiesRequestFormat } from '../format/buddy/load/index.ts'
import { BuddyPermissionFormat } from '../format/buddy/permission/notice/index.ts'
import { BuddyPermissionRequestFormat } from '../format/buddy/permission/request/index.ts'
import { BuddyRemovedFormat } from '../format/buddy/remove/notice/index.ts'
import { RemoveBuddyRequestFormat } from '../format/buddy/remove/request/index.ts'
import { BuddyRoomsFormat } from '../format/buddy/room/reply/index.ts'
import { BuddyRoomRequestFormat } from '../format/buddy/room/request/index.ts'
import { BuddyUpdateFormat } from '../format/buddy/update/index.ts'
import { BuddyVariablesRequestFormat } from '../format/buddy/variables/index.ts'
import { AdminMessageFormat } from '../format/chat/admin/index.ts'
import { ModeratorMessageFormat } from '../format/chat/moderator/message/index.ts'
import { ModeratorMessageRequestFormat } from '../format/chat/moderator/request/index.ts'
import { PrivateMessageFormat } from '../format/chat/private/message/index.ts'
import { PrivateMessageRequestFormat } from '../format/chat/private/request/index.ts'
import { PublicMessageFormat } from '../format/chat/public/message/index.ts'
import { PublicMessageRequestFormat } from '../format/chat/public/request/index.ts'
import { RoomAddedFormat } from '../format/create/added/index.ts'
import { RoomDeletedFormat } from '../format/create/deleted/index.ts'
import { CreateRoomRefusedFormat } from '../format/create/refused/index.ts'
import { CreateRoomRequestFormat } from '../format/create/request/index.ts'
import { DataObjectGroupRequestFormat } from '../format/data/group/index.ts'
import { DataObjectFormat } from '../format/data/message/index.ts'
import { DataObjectRequestFormat } from '../format/data/request/index.ts'
import { JoinAcceptedFormat } from '../format/join/accepted/index.ts'
import { JoinRefusedFormat } from '../format/join/refused/index.ts'
import { JoinRoomRequestFormat } from '../format/join/request/index.ts'
import { RandomKeyFormat } from '../format/key/reply/index.ts'
import { RandomKeyRequestFormat } from '../format/key/request/index.ts'
import { RoomLeftFormat } from '../format/leave/notice/index.ts'
import { LeaveRoomRequestFormat } from '../format/leave/request/index.ts'
import { LoginAcceptedFormat } from '../format/login/accepted/index.ts'
import { LoginRefusedFormat } from '../format/login/refused/index.ts'
import { LoginRequestFormat } from '../format/login/request/index.ts'
import { LoggedOutFormat } from '../format/logout/notice/index.ts'
import { LogoutRequestFormat } from '../format/logout/request/index.ts'
import { RoundTripReplyFormat } from '../format/ping/reply/index.ts'
import { RoundTripRequestFormat } from '../format/ping/request/index.ts'
import { UserCountFormat } from '../format/presence/count/index.ts'
import { UserEnteredFormat } from '../format/presence/entered/index.ts'
import { UserLeftFormat } from '../format/presence/left/index.ts'
import { AutoJoinRequestFormat } from '../format/rooms/auto/index.ts'
import { RoomListFormat } from '../format/rooms/list/index.ts'
import { RoomListRequestFormat } from '../format/rooms/request/index.ts'
import { BecamePlayerFormat } from '../format/seat/player/notice/index.ts'
import { BecomePlayerRequestFormat } from '../format/seat/player/request/index.ts'
import { BecameSpectatorFormat } from '../format/seat/spectator/notice/index.ts'
import { BecomeSpectatorRequestFormat } from '../format/seat/spectator/request/index.ts'
import { RoomVariablesRequestFormat } from '../format/variables/room/request/index.ts'
import { RoomVariablesUpdateFormat } from '../format/variables/room/update/index.ts'
import { UserVariablesRequestFormat } from '../format/variables/user/request/index.ts'
import { UserVariablesUpdateFormat } from '../format/variables/user/update/index.ts'
import { VersionAcceptedFormat } from '../format/version/accepted/index.ts'
import { VersionRefusedFormat } from '../format/version/refused/index.ts'
import { VersionRequestFormat } from '../format/version/request/index.ts'
import type { SystemFormat } from '../format/system/index.ts'

/**
 * Every system message the protocol knows out of the box
 * @class
 */
export class Catalogue {
  /**
   * Formats for what clients send
   */
  public requests(): SystemFormat[] {
    return [
      new AddBuddyRequestFormat(),
      new BlockBuddyRequestFormat(),
      new ClearBuddiesRequestFormat(),
      new LoadBuddiesRequestFormat(),
      new BuddyPermissionRequestFormat(),
      new RemoveBuddyRequestFormat(),
      new BuddyRoomRequestFormat(),
      new BuddyVariablesRequestFormat(),
      new ModeratorMessageRequestFormat(),
      new PrivateMessageRequestFormat(),
      new PublicMessageRequestFormat(),
      new CreateRoomRequestFormat(),
      new DataObjectGroupRequestFormat(),
      new DataObjectRequestFormat(),
      new JoinRoomRequestFormat(),
      new RandomKeyRequestFormat(),
      new LeaveRoomRequestFormat(),
      new LoginRequestFormat(),
      new LogoutRequestFormat(),
      new RoundTripRequestFormat(),
      new AutoJoinRequestFormat(),
      new RoomListRequestFormat(),
      new BecomePlayerRequestFormat(),
      new BecomeSpectatorRequestFormat(),
      new RoomVariablesRequestFormat(),
      new UserVariablesRequestFormat(),
      new VersionRequestFormat(),
    ]
  }

  /**
   * Formats for what servers send
   */
  public replies(): SystemFormat[] {
    return [
      new BuddyAddedFormat(),
      new BuddyListFormat(),
      new BuddyPermissionFormat(),
      new BuddyRemovedFormat(),
      new BuddyRoomsFormat(),
      new BuddyUpdateFormat(),
      new AdminMessageFormat(),
      new ModeratorMessageFormat(),
      new PrivateMessageFormat(),
      new PublicMessageFormat(),
      new RoomAddedFormat(),
      new RoomDeletedFormat(),
      new CreateRoomRefusedFormat(),
      new DataObjectFormat(),
      new JoinAcceptedFormat(),
      new JoinRefusedFormat(),
      new RandomKeyFormat(),
      new RoomLeftFormat(),
      new LoginAcceptedFormat(),
      new LoginRefusedFormat(),
      new LoggedOutFormat(),
      new RoundTripReplyFormat(),
      new UserCountFormat(),
      new UserEnteredFormat(),
      new UserLeftFormat(),
      new RoomListFormat(),
      new BecamePlayerFormat(),
      new BecameSpectatorFormat(),
      new RoomVariablesUpdateFormat(),
      new UserVariablesUpdateFormat(),
      new VersionAcceptedFormat(),
      new VersionRefusedFormat(),
    ]
  }
}
