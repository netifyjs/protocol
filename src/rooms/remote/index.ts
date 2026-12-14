/**
 * Tracks room names hosted on remote shards and reverse room-to-shard interest
 * @class
 */
export class RemoteRooms {
  /**
   * Safety cap on tracked remote rooms per peer if maxRooms is unlimited
   */
  private static readonly defaultMaxRemoteRooms: number = 65536

  /**
   * Maximum room name length, 0 for unlimited
   */
  private readonly maxNameLength: number

  /**
   * Maximum remote room names tracked per peer shard
   */
  private readonly remoteRoomLimit: number

  /**
   * Room names each remote shard currently hosts
   */
  private readonly remoteRooms: Map<number, Set<string>>

  /**
   * Remote shards hosting each room name
   */
  private readonly remoteByRoom: Map<string, Set<number>>

  /**
   * @param maxRooms local room cap used to bound remote shards, 0 for default cap
   * @param maxNameLength maximum room name length, 0 for unlimited
   */
  public constructor(maxRooms: number, maxNameLength: number) {
    this.maxNameLength = maxNameLength
    this.remoteRoomLimit =
      maxRooms > 0 ? maxRooms : RemoteRooms.defaultMaxRemoteRooms
    this.remoteRooms = new Map<number, Set<string>>()
    this.remoteByRoom = new Map<string, Set<number>>()
  }

  /**
   * Whether a peer shard has a tracked room set
   * @param shard remote shard id
   */
  public hasShard(shard: number): boolean {
    return this.remoteRooms.has(shard)
  }

  /**
   * Whether any remote shard currently hosts a room
   * @param room target room name
   */
  public hasTargets(room: string): boolean {
    const remote = this.remoteByRoom.get(room)
    return remote !== undefined && remote.size > 0
  }

  /**
   * Appends every remote shard hosting a room into a target list
   * @param room target room name
   * @param targets reusable target list to append to
   */
  public collectTargets(room: string, targets: number[]): void {
    const remote = this.remoteByRoom.get(room)
    if (remote === undefined) return

    for (const shard of remote) targets.push(shard)
  }

  /**
   * Replaces a remote shard's tracked room set and reverse index entries
   * @param shard remote shard id
   * @param data room name list from the remote shard
   */
  public setShard(shard: number, data: readonly unknown[]): void {
    this.clearShard(shard)

    const next = new Set<string>()
    for (const entry of data) {
      if (!this.isValidName(entry)) continue
      if (next.size >= this.remoteRoomLimit) break

      next.add(entry)
    }

    this.remoteRooms.set(shard, next)
    for (const room of next) {
      let shards = this.remoteByRoom.get(room)
      if (shards === undefined) {
        shards = new Set<number>()
        this.remoteByRoom.set(room, shards)
      }

      shards.add(shard)
    }
  }

  /**
   * Applies an incremental remote room join or leave
   * @param shard remote shard id
   * @param data tuple of room name and joined flag
   */
  public updateShard(shard: number, data: unknown): void {
    if (!Array.isArray(data) || data.length < 2) return

    const room: unknown = data[0]
    const joined: unknown = data[1]
    if (!this.isValidName(room) || typeof joined !== 'boolean') return

    const wanted = this.remoteRooms.get(shard)
    if (wanted === undefined) return

    if (joined) {
      if (wanted.has(room) || wanted.size >= this.remoteRoomLimit) return

      wanted.add(room)
      let shards = this.remoteByRoom.get(room)
      if (shards === undefined) {
        shards = new Set<number>()
        this.remoteByRoom.set(room, shards)
      }

      shards.add(shard)
      return
    }

    if (!wanted.delete(room)) return

    const shards = this.remoteByRoom.get(room)
    if (shards !== undefined) {
      shards.delete(shard)
      if (shards.size === 0) this.remoteByRoom.delete(room)
    }
  }

  /**
   * Removes a remote shard from both room lookup tables
   * @param shard remote shard id
   */
  public clearShard(shard: number): void {
    const existing = this.remoteRooms.get(shard)
    if (existing === undefined) return

    for (const room of existing) {
      const shards = this.remoteByRoom.get(room)
      if (shards !== undefined) {
        shards.delete(shard)
        if (shards.size === 0) this.remoteByRoom.delete(room)
      }
    }

    this.remoteRooms.delete(shard)
  }

  /**
   * Clears all remote room lookup tables
   */
  public clear(): void {
    this.remoteRooms.clear()
    this.remoteByRoom.clear()
  }

  /**
   * Whether a remote room announcement respects name length limits
   * @param value candidate room name
   */
  private isValidName(value: unknown): value is string {
    if (typeof value !== 'string' || value.length === 0) return false

    return this.maxNameLength === 0 || value.length <= this.maxNameLength
  }
}
