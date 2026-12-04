import type { GameServerContext } from '../context/index.ts'

/**
 * Picks the Game Server a new game goes to
 * @class
 */
export class LoadBalancer {
  /**
   * Every known server in the order it registered
   */
  private readonly servers: GameServerContext[]

  /**
   * Weight of each load level from 0 to 9
   */
  private readonly weights: readonly number[]

  /**
   * Average level that opens the next priority group
   */
  private readonly up: number

  /**
   * Average level that closes a priority group again
   */
  private readonly down: number

  /**
   * Draws a number from 0 up to 1
   */
  private readonly random: () => number

  /**
   * Highest priority group in use
   */
  private priority: number

  /**
   * @param weights weight of each load level from 0 to 9
   * @param up average level that opens the next priority group
   * @param down average level that closes a priority group again
   * @param random draws a number from 0 up to 1
   */
  public constructor(
    weights: readonly number[],
    up: number,
    down: number,
    random: () => number,
  ) {
    this.servers = []
    this.weights = weights
    this.up = up
    this.down = down
    this.random = random
    this.priority = 0
  }

  /**
   * Starts considering a server
   * @param server who registered
   */
  public add(server: GameServerContext): void {
    if (!this.servers.includes(server)) this.servers.push(server)

    this.changed()
  }

  /**
   * Stops considering a server
   * @param server who's gone
   */
  public remove(server: GameServerContext): void {
    const index = this.servers.indexOf(server)
    if (index >= 0) this.servers.splice(index, 1)

    this.changed()
  }

  /**
   * Works out the priority group again after a load or state report
   */
  public changed(): void {
    const groups = [
      ...new Set<number>(
        this.selectable().map<number>(
          (server: GameServerContext): number => server.info.priority,
        ),
      ),
    ].sort((first: number, second: number): number => first - second)

    let next = groups.at(-1) ?? 0
    let level = 9
    for (const group of groups) {
      const average = this.average(group)
      if (average >= this.up) continue

      next = group
      level = average
      break
    }

    if (next < this.priority && level > this.down) return
    this.priority = next
  }

  /**
   * A server for a new game, or null
   * @param transport transport id of the client
   */
  public pick(transport: number): GameServerContext | null {
    const available = this.selectable().filter(
      (server: GameServerContext): boolean =>
        this.weight(server) > 0 && server.info.priority <= this.priority,
    )
    if (available.length === 0) return null

    const total = available.reduce<number>(
      (sum: number, server: GameServerContext): number =>
        sum + this.weight(server),
      0,
    )
    const drawn = Math.floor(this.random() * total)

    let running = 0
    for (const server of available) {
      running += this.weight(server)
      if (running > drawn && server.supports(transport)) return server
    }

    return (
      available.find((server: GameServerContext): boolean =>
        server.supports(transport),
      ) ?? null
    )
  }

  /**
   * Servers that take new games
   */
  private selectable(): GameServerContext[] {
    return this.servers.filter(
      (server: GameServerContext): boolean => server.selectable,
    )
  }

  /**
   * Weight of the level a server is at
   * @param server who to weigh
   */
  private weight(server: GameServerContext): number {
    return this.weights[server.level] ?? 0
  }

  /**
   * Rounded average level of one priority group
   * @param priority which group
   */
  private average(priority: number): number {
    const group = this.selectable().filter(
      (server: GameServerContext): boolean => server.info.priority === priority,
    )
    const sum = group.reduce<number>(
      (total: number, server: GameServerContext): number =>
        total + server.level,
      0,
    )

    return Math.round(sum / group.length)
  }
}
