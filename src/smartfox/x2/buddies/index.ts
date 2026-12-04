import type { BuddyListConfig } from '../config/index.ts'
import type { SfsObject } from '../data/object/index.ts'
import { Buddy } from '../entity/buddy/index.ts'
import { BuddyVariable } from '../entity/variable/buddy/index.ts'
import { VariableType } from '../entity/variable/type/index.ts'
import type { Member } from '../member/index.ts'
import { AddBuddyResponse } from '../packet/buddy/add/response/index.ts'
import { BlockBuddyResponse } from '../packet/buddy/block/response/index.ts'
import { InitBuddyListResponse } from '../packet/buddy/init/response/index.ts'
import {
  BuddyOnlineState,
  GoOnlineResponse,
} from '../packet/buddy/online/response/index.ts'
import { RemoveBuddyResponse } from '../packet/buddy/remove/response/index.ts'
import { SetBuddyVariablesResponse } from '../packet/buddy/variables/response/index.ts'
import { ErrorCode } from '../packet/error/codes/index.ts'
import type { SfsError } from '../packet/error/index.ts'
import { GenericMessageResponse } from '../packet/message/response/index.ts'
import { MemoryRosterStore } from '../roster/memory/index.ts'
import type { BuddyEntry } from '../roster/record/index.ts'
import type { RosterStore } from '../roster/store/index.ts'
import type { Zone } from '../zone/index.ts'

/**
 * One name on a loaded buddy list
 */
type Listed = {
  /**
   * The buddy's name
   */
  readonly name: string

  /**
   * Whether the list's owner blocked them
   */
  blocked: boolean

  /**
   * Whether they're only on the list for this session
   */
  readonly temporary: boolean
}

/**
 * A user's buddy list while they're logged in
 */
type Roster = {
  /**
   * Everyone on the list, by name
   */
  readonly buddies: Map<string, Listed>

  /**
   * The owner's buddy variables, by name
   */
  readonly variables: Map<string, BuddyVariable>

  /**
   * Whether the owner shows as online to buddies
   */
  online: boolean
}

/**
 * A zone's buddy lists
 * @class
 */
export class Buddies {
  /**
   * What starts the name of a variable that outlives a session
   */
  public static readonly offlinePrefix: string = '$'

  /**
   * The zone the users are in
   */
  private readonly zone: Zone

  /**
   * Whether buddy lists are switched on
   */
  private readonly active: boolean

  /**
   * Most buddies on one list
   */
  private readonly maxBuddies: number

  /**
   * Most buddy variables per user
   */
  private readonly maxVariables: number

  /**
   * Whether someone who's added sees the adder as a buddy for the session
   */
  private readonly temporaryBuddies: boolean

  /**
   * Whether variables starting with a dollar sign outlive a session
   */
  private readonly offlineVariables: boolean

  /**
   * Custom states users can pick from
   */
  private readonly states: readonly string[]

  /**
   * Whether buddy messages go through the words filter
   */
  private readonly filterMessages: boolean

  /**
   * Where lists are kept between sessions
   */
  private readonly store: RosterStore

  /**
   * Loaded lists, by user id
   */
  private readonly rosters: Map<number, Roster>

  /**
   * @param zone the zone the users are in
   * @param config how buddy lists work, null to switch them off
   */
  public constructor(zone: Zone, config: BuddyListConfig | null) {
    this.zone = zone
    this.active = config !== null
    this.maxBuddies = config?.maxBuddies ?? 100
    this.maxVariables = config?.maxVariables ?? 15
    this.temporaryBuddies = config?.temporaryBuddies ?? true
    this.offlineVariables = config?.offlineVariables ?? true
    this.states = config?.states ?? ['Available', 'Away', 'Occupied']
    this.filterMessages = config?.filterMessages ?? false
    this.store = config?.store ?? new MemoryRosterStore()
    this.rosters = new Map<number, Roster>()
  }

  /**
   * Loads a user's list and shows them as online
   * @param member whose list it is
   */
  public async init(member: Member): Promise<void> {
    if (!this.active) {
      member.send(
        InitBuddyListResponse.failure(
          this.zone.error(
            ErrorCode.BUDDY_LIST_LOAD_FAILURE,
            'Buddy list is switched off',
          ),
        ),
      )
      return
    }

    let roster = this.rosters.get(member.id)
    if (roster === undefined) {
      try {
        roster = await this.load(member)
      } catch (cause) {
        this.zone.logger.warn({ err: cause }, 'Buddy store failed')
        member.send(
          InitBuddyListResponse.failure(
            this.zone.error(
              ErrorCode.BUDDY_LIST_LOAD_FAILURE,
              cause instanceof Error ? cause.message : String(cause),
            ),
          ),
        )
        return
      }

      if (this.zone.find(member.id) !== member) return
      this.rosters.set(member.id, roster)
    }

    const buddies: Buddy[] = []
    for (const listed of roster.buddies.values()) {
      buddies.push(await this.describe(member, listed))
    }

    member.send(
      InitBuddyListResponse.success(
        buddies,
        [...roster.variables.values()],
        this.states,
      ),
    )

    if (roster.online) this.appear(member, roster)
  }

  /**
   * Adds a name to a user's list
   * @param member whose list it is
   * @param name who to add
   */
  public async add(member: Member, name: string): Promise<void> {
    const roster = this.rosters.get(member.id)
    if (roster === undefined) {
      member.send(AddBuddyResponse.failure(this.unready()))
      return
    }

    const known = roster.buddies.get(name)
    if (known === undefined && roster.buddies.size >= this.maxBuddies) {
      member.send(
        AddBuddyResponse.failure(
          this.zone.error(ErrorCode.BUDDY_LIST_FULL, this.maxBuddies),
        ),
      )
      return
    }

    const listed: Listed = {
      name,
      blocked: known?.blocked ?? false,
      temporary: false,
    }
    roster.buddies.set(name, listed)
    await this.save(member, roster)

    member.send(AddBuddyResponse.success(await this.describe(member, listed)))

    const target = this.zone.named(name)
    const theirs = target === null ? undefined : this.rosters.get(target.id)
    if (target === null || theirs === undefined) return
    if (!this.temporaryBuddies || theirs.buddies.has(member.name)) return

    const guest: Listed = {
      name: member.name,
      blocked: false,
      temporary: true,
    }
    theirs.buddies.set(member.name, guest)
    target.send(AddBuddyResponse.success(await this.describe(target, guest)))
  }

  /**
   * Takes a name off a user's list
   * @param member whose list it is
   * @param name who to remove
   */
  public async remove(member: Member, name: string): Promise<void> {
    const roster = this.rosters.get(member.id)
    if (roster === undefined) {
      member.send(RemoveBuddyResponse.failure(this.unready()))
      return
    }

    if (!roster.buddies.delete(name)) return

    await this.save(member, roster)
    member.send(RemoveBuddyResponse.success(name))
  }

  /**
   * Blocks or unblocks a buddy
   * @param member whose list it is
   * @param name who to block
   * @param blocked whether they're blocked from now on
   */
  public async block(
    member: Member,
    name: string,
    blocked: boolean,
  ): Promise<void> {
    const roster = this.rosters.get(member.id)
    if (roster === undefined) {
      member.send(BlockBuddyResponse.failure(this.unready()))
      return
    }

    const known = roster.buddies.get(name)
    const target = this.zone.named(name)
    if (known === undefined && (target === null || !blocked)) {
      member.send(
        BlockBuddyResponse.failure(
          this.zone.error(ErrorCode.BUDDY_BLOCK_FAILURE, name),
        ),
      )
      return
    }

    const listed: Listed = known ?? { name, blocked, temporary: false }
    listed.blocked = blocked
    roster.buddies.set(name, listed)
    await this.save(member, roster)

    member.send(
      BlockBuddyResponse.success(
        name,
        blocked,
        known === undefined ? await this.describe(member, listed) : null,
      ),
    )

    const theirs = target === null ? undefined : this.rosters.get(target.id)
    if (target === null || theirs === undefined) return
    if (!theirs.online || !theirs.buddies.has(member.name) || !roster.online) {
      return
    }

    target.send(
      GoOnlineResponse.success(
        member.name,
        blocked ? BuddyOnlineState.OFFLINE : BuddyOnlineState.ONLINE,
        blocked ? -1 : member.id,
      ),
    )
  }

  /**
   * Sets a user's buddy variables and tells their buddies
   * @param member whose variables they are
   * @param variables what to set, a null value deletes
   */
  public async setVariables(
    member: Member,
    variables: readonly BuddyVariable[],
  ): Promise<void> {
    const roster = this.rosters.get(member.id)
    if (roster === undefined) {
      member.send(SetBuddyVariablesResponse.failure(this.unready()))
      return
    }

    const fresh = variables.filter(
      (variable: BuddyVariable): boolean =>
        variable.type !== VariableType.NULL &&
        !roster.variables.has(variable.name),
    )
    if (roster.variables.size + fresh.length > this.maxVariables) {
      member.send(
        SetBuddyVariablesResponse.failure(
          this.zone.error(
            ErrorCode.BUDDY_TOO_MANY_VARIABLES,
            this.maxVariables,
          ),
        ),
      )
      return
    }

    const changed: BuddyVariable[] = []
    for (const variable of variables) {
      if (variable.name === Buddy.ONLINE) continue

      if (variable.type === VariableType.NULL) {
        if (roster.variables.delete(variable.name)) changed.push(variable)
        continue
      }

      roster.variables.set(variable.name, variable)
      changed.push(variable)
    }

    if (changed.length === 0) return

    await this.save(member, roster)

    const packet = SetBuddyVariablesResponse.success(member.name, changed)
    member.send(packet)
    if (roster.online) this.zone.tell(this.watchers(member, roster), packet)
  }

  /**
   * Shows a user as online or offline to their buddies
   * @param member who's changing state
   * @param online whether they show as online
   */
  public async goOnline(member: Member, online: boolean): Promise<void> {
    const roster = this.rosters.get(member.id)
    if (roster === undefined) {
      member.send(GoOnlineResponse.failure(this.unready()))
      return
    }

    const watchers = this.watchers(member, roster)
    roster.online = online
    roster.variables.set(Buddy.ONLINE, BuddyVariable.of(Buddy.ONLINE, online))
    await this.save(member, roster)

    const packet = GoOnlineResponse.success(
      member.name,
      online ? BuddyOnlineState.ONLINE : BuddyOnlineState.OFFLINE,
      online ? member.id : -1,
    )
    member.send(packet)

    if (online) this.appear(member, roster)
    else this.zone.tell(watchers, packet)
  }

  /**
   * Passes a message to a buddy and echoes it to its sender
   * @param member who's talking
   * @param recipient who it's for
   * @param text what they said
   * @param params whatever they attached, or null
   */
  public message(
    member: Member,
    recipient: Member,
    text: string,
    params: SfsObject | null = null,
  ): void {
    const mine = this.rosters.get(member.id)
    const theirs = this.rosters.get(recipient.id)
    if (mine === undefined || theirs === undefined) return
    if (!mine.online || !theirs.online) return

    const listed = mine.buddies.get(recipient.name)
    if (listed === undefined || listed.blocked) return
    if (theirs.buddies.get(member.name)?.blocked === true) return

    const clean = this.filterMessages
      ? this.zone.chat.clean(member, text)
      : text
    if (clean === null) return

    const packet = GenericMessageResponse.buddyMessage(member.id, clean, params)
    recipient.send(packet)
    member.send(packet)
  }

  /**
   * Tells a user's buddies they left and forgets their list
   * @param member who left the zone
   */
  public leave(member: Member): void {
    const roster = this.rosters.get(member.id)
    if (roster === undefined) return

    this.rosters.delete(member.id)
    if (!roster.online) return

    this.zone.tell(
      this.watchers(member, roster),
      GoOnlineResponse.success(
        member.name,
        BuddyOnlineState.LEFT_THE_SERVER,
        -1,
      ),
    )
  }

  /**
   * The error for a request that came before the list was loaded
   */
  private unready(): SfsError {
    return this.zone.error(
      ErrorCode.BUDDY_LIST_LOAD_FAILURE,
      'Buddy list is not initialised',
    )
  }

  /**
   * Reads a user's list from the store
   * @param member whose list it is
   */
  private async load(member: Member): Promise<Roster> {
    const record = await this.store.load(this.zone.name, member.name)
    const roster: Roster = {
      buddies: new Map<string, Listed>(),
      variables: new Map<string, BuddyVariable>(),
      online: true,
    }

    for (const entry of record?.buddies ?? []) {
      roster.buddies.set(entry.name, {
        name: entry.name,
        blocked: entry.blocked,
        temporary: false,
      })
    }

    for (const variable of record?.variables ?? []) {
      roster.variables.set(variable.name, variable)
    }

    const online = roster.variables.get(Buddy.ONLINE)?.value
    roster.online = typeof online === 'boolean' ? online : true

    return roster
  }

  /**
   * Writes a user's list to the store
   * @param member whose list it is
   * @param roster the list as it stands
   */
  private save(member: Member, roster: Roster): Promise<void> {
    return this.store
      .save(this.zone.name, member.name, {
        buddies: [...roster.buddies.values()]
          .filter((listed: Listed): boolean => !listed.temporary)
          .map((listed: Listed): BuddyEntry => ({
            name: listed.name,
            blocked: listed.blocked,
          })),
        variables: this.offlineVariables
          ? [...roster.variables.values()].filter(
              (variable: BuddyVariable): boolean =>
                variable.name.startsWith(Buddies.offlinePrefix),
            )
          : [],
      })
      .catch((err: unknown): void => {
        this.zone.logger.warn({ err }, 'Buddy store failed')
      })
  }

  /**
   * A buddy as the list's owner should see them right now
   * @param owner whose list it is
   * @param listed the entry on the list
   */
  private async describe(owner: Member, listed: Listed): Promise<Buddy> {
    const target = this.zone.named(listed.name)
    const theirs = target === null ? undefined : this.rosters.get(target.id)
    const visible =
      target !== null &&
      theirs?.online === true &&
      theirs.buddies.get(owner.name)?.blocked !== true

    const buddy = Buddy.of(
      visible ? target.id : -1,
      listed.name,
      listed.blocked,
      listed.temporary,
    )

    const variables = visible
      ? [...theirs.variables.values()]
      : await this.remembered(listed.name)
    for (const variable of variables) {
      buddy.variables.set(variable.name, variable)
    }

    if (!visible) {
      buddy.variables.set(Buddy.ONLINE, BuddyVariable.of(Buddy.ONLINE, false))
    }

    return buddy
  }

  /**
   * The variables an absent user left behind
   * @param name who to look up
   */
  private async remembered(name: string): Promise<readonly BuddyVariable[]> {
    if (!this.offlineVariables) return []

    const record = await this.store
      .load(this.zone.name, name)
      .catch((err: unknown): null => {
        this.zone.logger.warn({ err }, 'Buddy store failed')

        return null
      })

    return record?.variables ?? []
  }

  /**
   * Shows a user as online to everyone who has them listed
   * @param member who came online
   * @param roster their list
   */
  private appear(member: Member, roster: Roster): void {
    const watchers = this.watchers(member, roster)
    const variables = [...roster.variables.values()]

    this.zone.tell(
      watchers,
      GoOnlineResponse.success(member.name, BuddyOnlineState.ONLINE, member.id),
    )
    if (variables.length === 0) return

    this.zone.tell(
      watchers,
      SetBuddyVariablesResponse.success(member.name, variables),
    )
  }

  /**
   * Everyone online who has a user listed and isn't blocked by them
   * @param member who's being watched
   * @param roster their list
   */
  private watchers(member: Member, roster: Roster): Member[] {
    const watchers: Member[] = []

    for (const [id, theirs] of this.rosters) {
      const other = this.zone.find(id)
      if (other === null || other === member || !theirs.online) continue
      if (!theirs.buddies.has(member.name)) continue
      if (roster.buddies.get(other.name)?.blocked === true) continue

      watchers.push(other)
    }

    return watchers
  }
}
