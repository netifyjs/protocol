import type { Actor } from '../actor/index.ts'

/**
 * The interest groups of one room
 * @class
 */
export class InterestGroups {
  /**
   * Members that are connected, by group id
   */
  private readonly members: Map<number, Set<Actor>>

  /**
   * Starts with no groups
   */
  public constructor() {
    this.members = new Map<number, Set<Actor>>()
  }

  /**
   * Who's in a group
   * @param id which group
   */
  public of(id: number): ReadonlySet<Actor> {
    return this.group(id)
  }

  /**
   * Puts an actor in some groups
   * @param actor who joins
   * @param ids the groups, none for every group there is
   */
  public add(actor: Actor, ids: Uint8Array): void {
    const wanted = ids.length === 0 ? [...this.members.keys()] : [...ids]

    for (const id of wanted) {
      this.group(id).add(actor)
      actor.groups.add(id)
    }
  }

  /**
   * Takes an actor out of some groups
   * @param actor who leaves
   * @param ids the groups, none for every group it's in
   */
  public remove(actor: Actor, ids: Uint8Array): void {
    const unwanted = ids.length === 0 ? [...actor.groups] : [...ids]

    for (const id of unwanted) {
      this.members.get(id)?.delete(actor)
      actor.groups.delete(id)
    }
  }

  /**
   * Stops sending to an actor that went away
   * @param actor who went away
   */
  public suspend(actor: Actor): void {
    for (const id of actor.groups) {
      this.members.get(id)?.delete(actor)
    }
  }

  /**
   * Sends to an actor again after it came back
   * @param actor who came back
   */
  public resume(actor: Actor): void {
    for (const id of actor.groups) {
      this.group(id).add(actor)
    }
  }

  /**
   * Takes an actor out of every group for good
   * @param actor who left
   */
  public forget(actor: Actor): void {
    this.suspend(actor)
    actor.groups.clear()
  }

  /**
   * Ids of every group there is
   */
  public ids(): readonly number[] {
    return [...this.members.keys()]
  }

  /**
   * Makes a group and notes it on an actor that's away
   * @param actor who was in it
   * @param id which group
   */
  public recall(actor: Actor | null, id: number): void {
    this.group(id)
    actor?.groups.add(id)
  }

  /**
   * The members of a group, made if missing
   * @param id which group
   */
  private group(id: number): Set<Actor> {
    const known = this.members.get(id)
    if (known !== undefined) return known

    const members = new Set<Actor>()
    this.members.set(id, members)

    return members
  }
}
