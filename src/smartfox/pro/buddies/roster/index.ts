import { Buddy } from '../../buddy/index.ts'
import { BuddyAdded } from '../../packet/buddy/add/notice/index.ts'
import { BuddyList } from '../../packet/buddy/list/index.ts'
import { BuddyPermission } from '../../packet/buddy/permission/notice/index.ts'
import { BuddyRemoved } from '../../packet/buddy/remove/notice/index.ts'
import { BuddyRooms } from '../../packet/buddy/room/reply/index.ts'
import { BuddyUpdate } from '../../packet/buddy/update/index.ts'
import type { User } from '../../user/index.ts'
import type { Zone } from '../../zone/index.ts'
import type { BuddyRecord, BuddyStore } from '../store/index.ts'

/**
 * How buddy lists behave
 */
export type BuddyOptions = {
  /**
   * Most buddies on one list
   */
  readonly limit: number

  /**
   * Whether the other side has to agree to an add
   */
  readonly permission: boolean
}

/**
 * The list of someone who's online
 */
type Book = {
  /**
   * Names on the list
   */
  readonly buddies: Set<string>

  /**
   * Names on the list that are blocked
   */
  readonly blocked: Set<string>

  /**
   * The owner's buddy variables
   */
  readonly variables: Map<string, string>
}

/**
 * Buddy lists of everyone online, and who hears about whom
 * @class
 */
export class BuddyRoster {
  /**
   * Where users and their connections are
   */
  private readonly zone: Zone

  /**
   * Where lists are kept between sessions
   */
  private readonly store: BuddyStore

  /**
   * How lists behave
   */
  private readonly options: BuddyOptions

  /**
   * Lists by owner name
   */
  private readonly books: Map<string, Book>

  /**
   * Online owners by the name they have on their list
   */
  private readonly watchers: Map<string, Set<string>>

  /**
   * Names waiting for an answer, by who was asked
   */
  private readonly pending: Map<string, Set<string>>

  /**
   * @param zone where users and their connections are
   * @param store where lists are kept between sessions
   * @param options how lists behave
   */
  public constructor(zone: Zone, store: BuddyStore, options: BuddyOptions) {
    this.zone = zone
    this.store = store
    this.options = options
    this.books = new Map<string, Book>()
    this.watchers = new Map<string, Set<string>>()
    this.pending = new Map<string, Set<string>>()
  }

  /**
   * Loads the list of someone who just logged in
   * @param user who logged in
   */
  public async open(user: User): Promise<void> {
    const record = await this.store
      .load(user.name)
      .catch((err: unknown): undefined => {
        this.zone.logger.warn({ err }, 'Buddy store failed')

        return undefined
      })
    if (record === undefined || this.zone.find(user.name) !== user) return

    const book: Book = {
      buddies: new Set<string>(record?.buddies ?? []),
      blocked: new Set<string>(record?.blocked ?? []),
      variables: new Map<string, string>(
        Object.entries(record?.variables ?? {}),
      ),
    }
    this.books.set(user.name, book)

    for (const name of book.buddies) {
      this.watch(user.name, name)
    }

    this.publish(user.name)
  }

  /**
   * Forgets the list of someone who left
   * @param user who left
   */
  public close(user: User): void {
    const book = this.books.get(user.name)
    if (book === undefined) return

    for (const name of book.buddies) {
      this.watchers.get(name)?.delete(user.name)
    }

    this.books.delete(user.name)
    this.pending.delete(user.name)
    this.publish(user.name)
  }

  /**
   * Sends a user their list
   * @param user who asked
   */
  public list(user: User): void {
    const book = this.books.get(user.name)
    if (book === undefined) return

    const buddies: Buddy[] = []
    for (const name of book.buddies) {
      buddies.push(this.view(user.name, book, name))
    }

    this.zone.send(user.id, BuddyList.of(book.variables, buddies))
  }

  /**
   * Puts someone on a user's list, or asks them first
   * @param user whose list
   * @param name who to add
   */
  public async add(user: User, name: string): Promise<void> {
    const book = this.books.get(user.name)
    if (book === undefined || book.buddies.has(name)) return

    const reason = this.refusal(user, book, name)
    if (reason !== null) {
      this.zone.send(user.id, BuddyUpdate.of(null, reason))
      return
    }

    const target = this.zone.find(name)
    if (!this.options.permission || target === null) {
      await this.attach(user, book, name)
      return
    }

    const asked = this.pending.get(target.name) ?? new Set<string>()
    asked.add(user.name)
    this.pending.set(target.name, asked)
    this.zone.send(target.id, BuddyPermission.of(user.name, ''))
  }

  /**
   * Takes an answer to an earlier request
   * @param user who answered
   * @param name who asked
   * @param granted whether they agreed
   */
  public async permit(
    user: User,
    name: string,
    granted: boolean,
  ): Promise<void> {
    const asked = this.pending.get(user.name)?.delete(name) ?? false
    if (!asked || !granted) return

    const requester = this.zone.find(name)
    const theirs = this.books.get(name)
    if (requester !== null && theirs !== undefined) {
      await this.attach(requester, theirs, user.name)
    }

    const mine = this.books.get(user.name)
    if (mine === undefined || mine.buddies.has(name)) return
    if (mine.buddies.size >= this.options.limit) return

    await this.attach(user, mine, name)
  }

  /**
   * Takes someone off a user's list
   * @param user whose list
   * @param name who to remove
   */
  public async remove(user: User, name: string): Promise<void> {
    const book = this.books.get(user.name)
    if (!book?.buddies.delete(name)) return

    book.blocked.delete(name)
    this.watchers.get(name)?.delete(user.name)

    await this.save(user.name, book)
    this.zone.send(user.id, BuddyRemoved.of(name))
  }

  /**
   * Blocks or unblocks someone on a user's list
   * @param user whose list
   * @param name who to block
   * @param blocked whether they're blocked
   */
  public async block(
    user: User,
    name: string,
    blocked: boolean,
  ): Promise<void> {
    const book = this.books.get(user.name)
    if (!book?.buddies.has(name)) return

    if (blocked) book.blocked.add(name)
    else book.blocked.delete(name)

    await this.save(user.name, book)
    this.zone.send(
      user.id,
      BuddyUpdate.of(this.view(user.name, book, name), ''),
    )
    this.tell(name, user.name)
  }

  /**
   * Changes a user's buddy variables and tells whoever lists them
   * @param user whose variables
   * @param variables what changed
   */
  public async variables(
    user: User,
    variables: ReadonlyMap<string, string>,
  ): Promise<void> {
    const book = this.books.get(user.name)
    if (book === undefined) return

    for (const [name, value] of variables) {
      book.variables.set(name, value)
    }

    await this.save(user.name, book)
    this.publish(user.name)
  }

  /**
   * Empties a user's list
   * @param user whose list
   */
  public async clear(user: User): Promise<void> {
    const book = this.books.get(user.name)
    if (book === undefined) return

    for (const name of book.buddies) {
      this.watchers.get(name)?.delete(user.name)
    }

    book.buddies.clear()
    book.blocked.clear()

    await this.save(user.name, book)
    this.list(user)
  }

  /**
   * Tells a user which rooms a buddy is in
   * @param user who asked
   * @param buddy id of the buddy
   */
  public rooms(user: User, buddy: number): void {
    const target = this.zone.users.get(buddy)
    const book = this.books.get(user.name)
    if (target === undefined || book === undefined) return
    if (!book.buddies.has(target.name)) return

    this.zone.send(user.id, BuddyRooms.of(this.zone.joined(target)))
  }

  /**
   * Why someone can't be added, or null
   * @param user whose list
   * @param book the list itself
   * @param name who to add
   */
  private refusal(user: User, book: Book, name: string): string | null {
    if (name.length === 0) return this.zone.messages.buddyMissing
    if (name === user.name) return this.zone.messages.buddySelf
    return book.buddies.size >= this.options.limit
      ? this.zone.messages.buddyListFull
      : null
  }

  /**
   * Adds a name to a list, saves it and tells its owner
   * @param user whose list
   * @param book the list itself
   * @param name who to add
   */
  private async attach(user: User, book: Book, name: string): Promise<void> {
    book.buddies.add(name)
    this.watch(user.name, name)

    await this.save(user.name, book)
    this.zone.send(user.id, BuddyAdded.of(this.view(user.name, book, name)))
  }

  /**
   * Notes that an owner wants news about a name
   * @param owner whose list
   * @param name who's on it
   */
  private watch(owner: string, name: string): void {
    const owners = this.watchers.get(name) ?? new Set<string>()
    owners.add(owner)
    this.watchers.set(name, owners)
  }

  /**
   * Tells everyone who lists a name how they're doing
   * @param name who changed
   */
  private publish(name: string): void {
    const owners = this.watchers.get(name)
    if (owners === undefined) return

    for (const owner of owners) {
      this.tell(owner, name)
    }
  }

  /**
   * Sends one owner fresh news about a name on their list
   * @param owner whose list
   * @param name who changed
   */
  private tell(owner: string, name: string): void {
    const user = this.zone.find(owner)
    const book = this.books.get(owner)
    if (user === null || book === undefined) return
    if (!book.buddies.has(name)) return

    this.zone.send(user.id, BuddyUpdate.of(this.view(owner, book, name), ''))
  }

  /**
   * A buddy the way one owner sees them
   * @param owner whose list
   * @param book the list itself
   * @param name who's on it
   */
  private view(owner: string, book: Book, name: string): Buddy {
    const target = this.zone.find(name)
    const theirs = this.books.get(name)
    const hidden = theirs === undefined || theirs.blocked.has(owner)
    if (target === null || theirs === undefined || hidden) {
      return Buddy.of(-1, name, false, book.blocked.has(name))
    }

    const buddy = Buddy.of(target.id, name, true, book.blocked.has(name))
    for (const [key, value] of theirs.variables) {
      buddy.variables.set(key, value)
    }

    return buddy
  }

  /**
   * Writes a list to the store
   * @param name whose list
   * @param book the list itself
   */
  private save(name: string, book: Book): Promise<void> {
    const record: BuddyRecord = {
      buddies: [...book.buddies],
      blocked: [...book.blocked],
      variables: Object.fromEntries<string>(book.variables),
    }

    return this.store.save(name, record).catch((err: unknown): void => {
      this.zone.logger.warn({ err }, 'Buddy store failed')
    })
  }
}
