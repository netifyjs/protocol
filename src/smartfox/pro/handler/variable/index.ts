import { on } from '../../../../dispatch/route/index.ts'
import type { Session } from '../../../../dispatch/session/index.ts'
import { RoomVariablesRequest } from '../../packet/variables/room/request/index.ts'
import { RoomVariablesUpdate } from '../../packet/variables/room/update/index.ts'
import { UserVariablesRequest } from '../../packet/variables/user/request/index.ts'
import { UserVariablesUpdate } from '../../packet/variables/user/update/index.ts'
import type { User } from '../../user/index.ts'
import type { VariableValue } from '../../variable/index.ts'
import { Zone } from '../../zone/index.ts'

/**
 * User and room variables
 * @class
 */
export class VariableHandler {
  /**
   * Changes the user's variables and tells their rooms
   * @param session the connection
   * @param packet what changed
   */
  @on<UserVariablesRequest>(UserVariablesRequest)
  public user(session: Session<User>, packet: UserVariablesRequest): void {
    const zone = Zone.holding(session)
    const user = session.user
    if (zone === null || user === null) return

    const changed = new Map<string, VariableValue>()
    for (const [name, value] of packet.variables) {
      const fresh = !user.variables.has(name)
      if (fresh && user.variables.size >= zone.limits.userVariables) continue

      if (value === null) user.variables.delete(name)
      else user.variables.set(name, value)

      changed.set(name, value)
    }

    if (changed.size === 0) return
    for (const room of zone.joined(user)) {
      zone.tell(
        room,
        UserVariablesUpdate.of(room, user.id, changed),
        session.channel,
      )
    }
  }

  /**
   * Changes the room variables the user is allowed to touch
   * @param session the connection
   * @param packet what changed
   */
  @on<RoomVariablesRequest>(RoomVariablesRequest)
  public room(session: Session<User>, packet: RoomVariablesRequest): void {
    const zone = Zone.holding(session)
    const user = session.user
    const room = zone?.rooms.get(packet.room)
    if (zone === null || user === null || room === undefined) return
    if (!room.users.has(user.id)) return

    const changed = new Map<string, VariableValue>()
    for (const variable of packet.variables) {
      const fresh = !room.variables.has(variable.name)
      if (fresh && room.variables.size >= zone.limits.roomVariables) continue
      if (!zone.claims.allows(room.id, variable.name, user.id)) continue

      if (variable.value === null) room.variables.delete(variable.name)
      else room.variables.set(variable.name, variable.value)

      zone.claims.record(room.id, variable, user.id, packet.owned)
      changed.set(variable.name, variable.value)
    }

    if (changed.size === 0) return
    zone.tell(room.id, RoomVariablesUpdate.of(room.id, user.id, changed))
  }
}
