import type { RoomVariable } from '../variable/index.ts'

/**
 * Who a room variable belongs to
 */
type Claim = {
  /**
   * Id of the user who set it
   */
  owner: number

  /**
   * Whether others are kept from changing it
   */
  locked: boolean

  /**
   * Whether it stays after its owner leaves the room
   */
  persistent: boolean
}

/**
 * Tracks who owns each room variable
 * @class
 */
export class Claims {
  /**
   * Claims by room id, then variable name
   */
  private readonly rooms: Map<number, Map<string, Claim>>

  /**
   * Starts with nothing owned
   */
  public constructor() {
    this.rooms = new Map<number, Map<string, Claim>>()
  }

  /**
   * Whether a user may change a variable
   * @param room id of the room it's in
   * @param name the variable
   * @param user id of who's asking
   */
  public allows(room: number, name: string, user: number): boolean {
    const claim = this.rooms.get(room)?.get(name)

    return claim === undefined || !claim.locked || claim.owner === user
  }

  /**
   * Notes a change to a variable
   * @param room id of the room it's in
   * @param variable what was set
   * @param user id of who set it
   * @param owned whether the setter takes it over
   */
  public record(
    room: number,
    variable: RoomVariable,
    user: number,
    owned: boolean,
  ): void {
    const claims = this.rooms.get(room) ?? new Map<string, Claim>()
    this.rooms.set(room, claims)

    if (variable.value === null) {
      claims.delete(variable.name)
      return
    }

    const known = claims.get(variable.name)
    claims.set(variable.name, {
      owner: known === undefined || owned ? user : known.owner,
      locked: variable.locked,
      persistent: variable.persistent,
    })
  }

  /**
   * Gives up a user's variables and names the ones to delete
   * @param room id of the room they left
   * @param user id of who left
   * @param gone whether they disconnected
   */
  public release(room: number, user: number, gone: boolean): string[] {
    const claims = this.rooms.get(room)
    if (claims === undefined) return []

    const names: string[] = []
    for (const [name, claim] of claims) {
      if (claim.owner !== user) continue
      if (claim.persistent && !gone) continue

      names.push(name)
      claims.delete(name)
    }

    return names
  }

  /**
   * Drops every claim in a room
   * @param room id of the room that closed
   */
  public forget(room: number): void {
    this.rooms.delete(room)
  }
}
