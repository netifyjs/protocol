import type { MMOSettings } from '../entity/settings/index.ts'
import { MMOItem } from '../entity/item/index.ts'
import { type ItemVariable } from '../entity/variable/item/index.ts'
import { VariableType } from '../entity/variable/type/index.ts'
import type { Vec3D } from '../entity/vector/index.ts'
import type { Hall, PlacedItem } from '../hall/index.ts'
import type { Member } from '../member/index.ts'
import { SetMMOItemVariablesEvent } from '../packet/event/item/index.ts'
import {
  type ProximityItem,
  type ProximityUser,
  SetUserPositionResponse,
} from '../packet/mmo/position/response/index.ts'
import type { Zone } from '../zone/index.ts'

/**
 * Who and what each user can see in MMO rooms
 * @class
 */
export class Proximity {
  /**
   * The zone the rooms are in
   */
  private readonly zone: Zone

  /**
   * Timers for rooms whose lists are due an update, by room id
   */
  private readonly due: Map<number, Timer>

  /**
   * Hands out item ids
   */
  private nextItem: number

  /**
   * @param zone the zone the rooms are in
   */
  public constructor(zone: Zone) {
    this.zone = zone
    this.due = new Map<number, Timer>()
    this.nextItem = 1
  }

  /**
   * Starts the clock on a user who joined and has no position yet
   * @param member who joined
   * @param hall the MMO room
   */
  public arrive(member: Member, hall: Hall): void {
    const seconds = hall.room.mmo?.userMaxLimboSeconds ?? 0
    if (seconds <= 0) return

    const timer = setTimeout((): void => {
      member.limbo.delete(hall.id)
      this.zone.rooms.leave(member, hall)
    }, seconds * 1000)
    timer.unref()

    member.limbo.set(hall.id, timer)
  }

  /**
   * Moves a user and schedules new lists for everyone around
   * @param member who moved
   * @param hall the MMO room
   * @param position where they are now
   */
  public setPosition(member: Member, hall: Hall, position: Vec3D): boolean {
    const mmo = hall.room.mmo
    if (mmo === null || !hall.members.has(member.id)) return false
    if (!this.inside(mmo, position)) return false

    const timer = member.limbo.get(hall.id)
    if (timer !== undefined) {
      clearTimeout(timer)
      member.limbo.delete(hall.id)
    }

    member.positions.set(hall.id, position)
    this.schedule(hall, mmo)

    return true
  }

  /**
   * Everyone in a room who has a user in their list
   * @param member who's being looked at
   * @param hall the MMO room
   */
  public watchers(member: Member, hall: Hall): Set<Member> {
    const watchers = new Set<Member>()

    for (const other of hall.members.values()) {
      if (other.nearby.get(hall.id)?.has(member.id) === true) {
        watchers.add(other)
      }
    }

    return watchers
  }

  /**
   * Takes a user out of everyone's list at once
   * @param member who's leaving the room
   * @param hall the MMO room
   */
  public vanish(member: Member, hall: Hall): void {
    const timer = member.limbo.get(hall.id)
    if (timer !== undefined) clearTimeout(timer)

    member.limbo.delete(hall.id)
    member.positions.delete(hall.id)
    member.nearby.delete(hall.id)
    member.items.delete(hall.id)

    for (const watcher of this.watchers(member, hall)) {
      watcher.nearby.get(hall.id)?.delete(member.id)
      watcher.send(SetUserPositionResponse.of(hall.id, [], [member.id]))
    }
  }

  /**
   * Puts a new item into a room
   * @param hall the MMO room
   * @param position where it stands
   * @param variables what it starts with
   */
  public place(
    hall: Hall,
    position: Vec3D,
    variables: readonly ItemVariable[] = [],
  ): MMOItem | null {
    const mmo = hall.room.mmo
    if (mmo === null || !this.inside(mmo, position)) return null

    const item = MMOItem.of(this.nextItem++)
    for (const variable of variables) {
      item.variables.set(variable.name, variable)
    }

    item.position = position
    hall.items.set(item.id, { item, position })
    this.schedule(hall, mmo)

    return item
  }

  /**
   * Moves an item
   * @param hall the MMO room
   * @param id the item's id
   * @param position where it stands now
   */
  public moveItem(hall: Hall, id: number, position: Vec3D): boolean {
    const mmo = hall.room.mmo
    const placed = hall.items.get(id)
    if (mmo === null || placed === undefined) return false
    if (!this.inside(mmo, position)) return false

    placed.position = position
    placed.item.position = position
    this.schedule(hall, mmo)

    return true
  }

  /**
   * Takes an item out of a room
   * @param hall the MMO room
   * @param id the item's id
   */
  public removeItem(hall: Hall, id: number): boolean {
    if (!hall.items.delete(id)) return false

    for (const member of hall.members.values()) {
      if (member.items.get(hall.id)?.delete(id) !== true) continue

      member.send(SetUserPositionResponse.of(hall.id, [], [], [], [id]))
    }

    return true
  }

  /**
   * Sets an item's variables and tells whoever can see it
   * @param hall the MMO room
   * @param id the item's id
   * @param variables what to set, a null value deletes
   */
  public setItemVariables(
    hall: Hall,
    id: number,
    variables: readonly ItemVariable[],
  ): boolean {
    const placed = hall.items.get(id)
    if (placed === undefined) return false

    for (const variable of variables) {
      if (variable.type === VariableType.NULL) {
        placed.item.variables.delete(variable.name)
      } else placed.item.variables.set(variable.name, variable)
    }

    const packet = SetMMOItemVariablesEvent.of(hall.id, id, variables)
    for (const member of hall.members.values()) {
      if (member.items.get(hall.id)?.has(id) === true) member.send(packet)
    }

    return true
  }

  /**
   * Sends every user in a room what changed around them
   * @param hall the MMO room
   */
  public refresh(hall: Hall): void {
    const mmo = hall.room.mmo
    if (mmo === null) return

    for (const member of hall.members.values()) {
      const position = member.positions.get(hall.id)
      if (position === undefined) continue

      this.update(member, hall, mmo, position)
    }
  }

  /**
   * Whether a position is within a room's map
   * @param mmo the room's MMO settings
   * @param position where something wants to be
   */
  private inside(mmo: MMOSettings, position: Vec3D): boolean {
    const low = mmo.lowerLimit
    const high = mmo.higherLimit
    if (low === null || high === null) return true

    return (
      position.x >= low.x &&
      position.y >= low.y &&
      position.z >= low.z &&
      position.x <= high.x &&
      position.y <= high.y &&
      position.z <= high.z
    )
  }

  /**
   * Books one refresh for a room, no sooner than its update interval
   * @param hall the MMO room
   * @param mmo the room's MMO settings
   */
  private schedule(hall: Hall, mmo: MMOSettings): void {
    if (this.due.has(hall.id)) return

    const timer = setTimeout(
      (): void => {
        this.due.delete(hall.id)
        if (this.zone.hall(hall.id) === hall) this.refresh(hall)
      },
      Math.max(0, mmo.proximityListUpdateMillis),
    )
    timer.unref()

    this.due.set(hall.id, timer)
  }

  /**
   * Works out one user's new lists and sends the difference
   * @param member whose lists they are
   * @param hall the MMO room
   * @param mmo the room's MMO settings
   * @param position where the user stands
   */
  private update(
    member: Member,
    hall: Hall,
    mmo: MMOSettings,
    position: Vec3D,
  ): void {
    const seen = member.nearby.get(hall.id) ?? new Set<number>()
    const held = member.items.get(hall.id) ?? new Set<number>()
    const users = new Set<number>()
    const items = new Set<number>()
    const addedUsers: ProximityUser[] = []
    const addedItems: ProximityItem[] = []

    for (const other of hall.members.values()) {
      const where = other.positions.get(hall.id)
      if (other === member || where === undefined) continue
      if (!position.within(where, mmo.defaultAOI)) continue

      users.add(other.id)
      if (seen.has(other.id)) continue

      const playerId = other.rooms.get(hall.id) ?? 0
      addedUsers.push({
        user: other.view(playerId),
        playerId,
        entry: mmo.sendAOIEntryPoint ? where : null,
      })
    }

    for (const placed of hall.items.values()) {
      if (!position.within(placed.position, mmo.defaultAOI)) continue

      items.add(placed.item.id)
      if (held.has(placed.item.id)) continue

      addedItems.push(this.entered(placed, mmo))
    }

    const removedUsers = [...seen].filter(
      (id: number): boolean => !users.has(id),
    )
    const removedItems = [...held].filter(
      (id: number): boolean => !items.has(id),
    )

    member.nearby.set(hall.id, users)
    member.items.set(hall.id, items)

    if (
      addedUsers.length + addedItems.length === 0 &&
      removedUsers.length + removedItems.length === 0
    ) {
      return
    }

    member.send(
      SetUserPositionResponse.of(
        hall.id,
        addedUsers,
        removedUsers,
        addedItems,
        removedItems,
      ),
    )
  }

  /**
   * An item as it enters someone's list
   * @param placed the item and where it stands
   * @param mmo the room's MMO settings
   */
  private entered(placed: PlacedItem, mmo: MMOSettings): ProximityItem {
    return {
      item: placed.item,
      entry: mmo.sendAOIEntryPoint ? placed.position : null,
    }
  }
}
