import type { EntrySetup } from '../entry/index.ts'
import { HookedRoom } from '../hooked/index.ts'
import type { GamePeer } from '../peer/index.ts'
import { Room, type RoomServices } from '../room/index.ts'

/**
 * Every room of one Game Server
 * @class
 */
export class Rooms {
  /**
   * What every room shares
   */
  private readonly services: RoomServices

  /**
   * Rooms by application, version and name
   */
  private readonly rooms: Map<string, Room>

  /**
   * Hears about every room that comes or goes
   */
  private readonly changed: () => void

  /**
   * @param services what every room shares
   * @param changed hears about every room that comes or goes
   */
  public constructor(services: RoomServices, changed: () => void) {
    this.services = services
    this.rooms = new Map<string, Room>()
    this.changed = changed
  }

  /**
   * What a room is filed under
   * @param application application it belongs to
   * @param version version of that application
   * @param name its name
   */
  private static key(
    application: string,
    version: string,
    name: string,
  ): string {
    return JSON.stringify([application, version, name])
  }

  /**
   * How many rooms there are
   */
  public get size(): number {
    return this.rooms.size
  }

  /**
   * Every room there is
   */
  public all(): readonly Room[] {
    return [...this.rooms.values()]
  }

  /**
   * The room with a name, or null
   * @param application application it belongs to
   * @param version version of that application
   * @param name its name
   */
  public find(application: string, version: string, name: string): Room | null {
    return this.rooms.get(Rooms.key(application, version, name)) ?? null
  }

  /**
   * A new room, or null if the name is taken
   * @param application application it belongs to
   * @param version version of that application
   * @param name its name
   */
  public create(
    application: string,
    version: string,
    name: string,
  ): Room | null {
    const key = Rooms.key(application, version, name)
    if (this.rooms.has(key)) return null

    const hooks = this.services.hooks
    const dispose = (): void => {
      this.rooms.delete(key)
      this.changed()
    }
    const room =
      hooks === null
        ? new Room(name, application, version, this.services, dispose)
        : new HookedRoom(
            name,
            application,
            version,
            this.services,
            dispose,
            hooks,
            key,
            (peer: GamePeer, setup: EntrySetup): void => {
              this.obtain(application, version, name).enter(peer, setup)
            },
          )
    this.rooms.set(key, room)
    this.changed()

    return room
  }

  /**
   * The room with a name, made if missing
   * @param application application it belongs to
   * @param version version of that application
   * @param name its name
   */
  public obtain(application: string, version: string, name: string): Room {
    const known = this.find(application, version, name)
    if (known !== null) return known

    const room = this.create(application, version, name)
    if (room === null) throw new Error('Room is already there')

    return room
  }

  /**
   * Drops quiet connections from every room
   */
  public check(): void {
    for (const room of this.all()) {
      room.check()
    }
  }

  /**
   * Stops every room's waits and forgets the rooms
   */
  public shutdown(): void {
    for (const room of this.all()) {
      room.halt()
    }

    this.rooms.clear()
  }
}
