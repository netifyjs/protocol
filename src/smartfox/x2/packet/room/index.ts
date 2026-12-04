export {
  ChangeRoomCapacityRequest,
  ChangeRoomCapacityResponse,
} from './capacity/index.ts'
export { CreateRoomRequest, CreateRoomResponse } from './create/index.ts'
export { JoinRoomRequest, JoinRoomResponse } from './join/index.ts'
export type { Occupant } from './join/index.ts'
export { LeaveRoomRequest } from './leave/index.ts'
export {
  ChangeRoomPasswordRequest,
  ChangeRoomPasswordResponse,
} from './password/index.ts'
export { QuickJoinOrCreateRoomRequest } from './quick/index.ts'
export {
  ChangeRoomNameRequest,
  ChangeRoomNameResponse,
} from './rename/index.ts'
export {
  SetRoomVariablesRequest,
  SetRoomVariablesResponse,
} from './variables/index.ts'
