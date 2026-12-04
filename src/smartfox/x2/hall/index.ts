import { AutoRemove, type AutoRemoveMode } from '../config/index.ts'
import type { MMOItem } from '../entity/item/index.ts'
import type { Room } from '../entity/room/index.ts'
import type { RoomVariable } from '../entity/variable/room/index.ts'
import type { Vec3D } from '../entity/vector/index.ts'
import type { Member } from '../member/index.ts'

/**
 * An item together with where it stands
 */
export type PlacedItem = {
  /**
   * The item
   */
  readonly item: MMOItem

  /**
   * Where it stands
   */
  position: Vec3D
}

/**
 * A room as the server runs it, with who's inside
 * @class
 */
export class Hall {
  /**
   * Seat number spectators get
   */
  public static readonly spectator: number = -1

  /**
   * What clients are told about the room
   */
  public readonly room: Room

  /**
   * Everyone inside, by user id
   */
  public readonly members: Map<number, Member>

  /**
   * Who set each room variable, by name, -1 for the server
   */
  public readonly owners: Map<string, number>

  /**
   * Names of the variables shown in room lists too
   */
  public readonly globals: Set<string>

  /**
   * Names of the variables clients never see
   */
  public readonly secret: Set<string>

  /**
   * Ids of users an invitation lets in without the password
   */
  public readonly invited: Set<number>

  /**
   * Items placed in an MMO room, by id
   */
  public readonly items: Map<number, PlacedItem>

  /**
   * When the room is taken away
   */
  public autoRemove: AutoRemoveMode

  /**
   * Name of whoever made it, or null
   */
  public creator: string | null

  /**
   * Clock time of the last head count sent, in ms
   */
  public counted: number

  /**
   * Timer for a head count that's waiting its turn, or null
   */
  public counting: Timer | null

  /**
   * @param room what clients are told about the room
   */
  private constructor(room: Room) {
    this.room = room
    this.members = new Map<number, Member>()
    this.owners = new Map<string, number>()
    this.globals = new Set<string>()
    this.secret = new Set<string>()
    this.invited = new Set<number>()
    this.items = new Map<number, PlacedItem>()
    this.autoRemove = AutoRemove.DEFAULT
    this.creator = null
    this.counted = 0
    this.counting = null
  }

  /**
   * An empty room
   * @param room what clients are told about the room
   */
  public static of(room: Room): Hall {
    return new Hall(room)
  }

  /**
   * Its id
   */
  public get id(): number {
    return this.room.id
  }

  /**
   * Its name
   */
  public get name(): string {
    return this.room.name
  }

  /**
   * The room as room lists show it
   */
  public listed(): Room {
    return this.room.view(
      [...this.room.variables.values()].filter(
        (variable: RoomVariable): boolean =>
          this.globals.has(variable.name) && !this.secret.has(variable.name),
      ),
    )
  }

  /**
   * The room as someone inside sees it
   */
  public detailed(): Room {
    return this.room.view(this.visible(this.room.variables.values()))
  }

  /**
   * The variables clients may see out of a list
   * @param variables any of the room's variables
   */
  public visible(variables: Iterable<RoomVariable>): RoomVariable[] {
    return [...variables].filter(
      (variable: RoomVariable): boolean => !this.secret.has(variable.name),
    )
  }

  /**
   * Lowest free player seat, or null
   */
  public seat(): number | null {
    const taken = new Set<number>()
    for (const member of this.members.values()) {
      taken.add(member.rooms.get(this.id) ?? 0)
    }

    for (let seat = 1; seat <= this.room.maxUsers; seat++) {
      if (!taken.has(seat)) return seat
    }

    return null
  }

  /**
   * Whether a seat number is a player's
   * @param playerId a seat in this room
   */
  public plays(playerId: number): boolean {
    return !this.room.game || playerId > 0
  }

  /**
   * Whether there's space for one more
   * @param spectator whether they'd watch
   */
  public fits(spectator: boolean): boolean {
    return spectator && this.room.game
      ? this.room.spectatorCount < this.room.maxSpectators
      : this.room.userCount < this.room.maxUsers
  }

  /**
   * Lets someone in and gives them a seat
   * @param member who's coming in
   * @param spectator whether they watch
   */
  public enter(member: Member, spectator: boolean): number {
    const watching = spectator && this.room.game
    const playerId = !this.room.game
      ? 0
      : watching
        ? Hall.spectator
        : (this.seat() ?? Hall.spectator)

    this.members.set(member.id, member)
    member.rooms.set(this.id, playerId)
    if (this.plays(playerId)) this.room.userCount += 1
    else this.room.spectatorCount += 1

    return playerId
  }

  /**
   * Takes someone out, false if they weren't inside
   * @param member who's going
   */
  public exit(member: Member): boolean {
    const playerId = member.rooms.get(this.id)
    if (playerId === undefined || !this.members.delete(member.id)) return false

    member.rooms.delete(this.id)
    if (this.plays(playerId)) this.room.userCount -= 1
    else this.room.spectatorCount -= 1

    return true
  }

  /**
   * Moves someone between playing and watching
   * @param member who's switching
   * @param playerId their new seat
   */
  public reseat(member: Member, playerId: number): void {
    const before = member.rooms.get(this.id) ?? 0
    if (this.plays(before)) this.room.userCount -= 1
    else this.room.spectatorCount -= 1

    member.rooms.set(this.id, playerId)
    if (this.plays(playerId)) this.room.userCount += 1
    else this.room.spectatorCount += 1
  }
}
