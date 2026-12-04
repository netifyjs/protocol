import type { CounterStore } from '../../pro/counters/store/index.ts'
import type { SfsObject } from '../data/object/index.ts'
import type { Hall } from '../hall/index.ts'
import type { Member } from '../member/index.ts'
import { GenericMessageResponse } from '../packet/message/response/index.ts'
import {
  type MessageRecipient,
  MessageRecipientMode,
} from '../packet/message/type/index.ts'
import type { WordsFilter } from '../words/index.ts'
import type { Zone } from '../zone/index.ts'

/**
 * Kicks one name collected in a stretch of time
 */
type Kicks = {
  /**
   * How many so far
   */
  total: number

  /**
   * Clock time they stop counting in ms
   */
  readonly until: number
}

/**
 * What the words filter does to someone it caught
 */
type Sentence = 'warn' | 'kick' | 'ban'

/**
 * Messages between a zone's users
 * @class
 */
export class Chat {
  /**
   * The zone the users are in
   */
  private readonly zone: Zone

  /**
   * Kicks the words filter gave each name
   */
  private readonly kicks: Map<string, Kicks>

  /**
   * @param zone the zone the users are in
   */
  public constructor(zone: Zone) {
    this.zone = zone
    this.kicks = new Map<string, Kicks>()
  }

  /**
   * Runs a text through the words filter and deals with offenders
   * @param member who wrote it
   * @param text what they wrote
   */
  public clean(member: Member, text: string): string | null {
    const words = this.zone.words
    if (words === null) return text

    const result = words.apply(text)
    if (result.found.length === 0) return result.text

    if (words.useWarnings) this.punish(member)

    const most = words.maxBadWordsPerMessage

    return most > 0 && result.found.length > most ? null : result.text
  }

  /**
   * Shows a room what one of its users said
   * @param member who's talking
   * @param hall the room
   * @param text what they said
   * @param params whatever they attached, or null
   */
  public publicMessage(
    member: Member,
    hall: Hall,
    text: string,
    params: SfsObject | null = null,
  ): void {
    if (!hall.members.has(member.id)) return
    if (!hall.room.permissions.allowPublicMessages) return

    const clean = this.clean(member, text)
    if (clean === null) return

    this.zone.tell(
      hall.room.mmo === null
        ? hall.members.values()
        : this.zone.rooms.witnesses(member, hall).add(member),
      GenericMessageResponse.publicMessage(hall.id, member.id, clean, params),
    )
  }

  /**
   * Passes a message to one user and echoes it to its sender
   * @param member who's talking
   * @param recipient who it's for
   * @param text what they said
   * @param params whatever they attached, or null
   */
  public privateMessage(
    member: Member,
    recipient: Member,
    text: string,
    params: SfsObject | null = null,
  ): void {
    const clean = this.clean(member, text)
    if (clean === null) return

    const packet = GenericMessageResponse.privateMessage(
      member.view(),
      clean,
      params,
    )
    recipient.send(packet)
    if (recipient !== member) member.send(packet)
  }

  /**
   * Sends a moderator's notice to a user, a room, a group or the zone
   * @param member who's sending it, null for the server
   * @param mode what kind of target it has
   * @param recipient the user id, room id or group id
   * @param text what it says
   * @param params whatever is attached, or null
   */
  public moderatorMessage(
    member: Member | null,
    mode: number,
    recipient: MessageRecipient | null,
    text: string,
    params: SfsObject | null = null,
  ): void {
    this.zone.tell(
      this.targets(mode, recipient),
      GenericMessageResponse.moderatorMessage(
        member === null ? this.zone.server : member.view(),
        text,
        params,
      ),
      member,
    )
  }

  /**
   * Sends an administrator's notice to a user, a room, a group or the zone
   * @param member who's sending it, null for the server
   * @param mode what kind of target it has
   * @param recipient the user id, room id or group id
   * @param text what it says
   * @param params whatever is attached, or null
   */
  public adminMessage(
    member: Member | null,
    mode: number,
    recipient: MessageRecipient | null,
    text: string,
    params: SfsObject | null = null,
  ): void {
    this.zone.tell(
      this.targets(mode, recipient),
      GenericMessageResponse.adminMessage(
        member === null ? this.zone.server : member.view(),
        text,
        params,
      ),
      member,
    )
  }

  /**
   * Passes an object to others in a room
   * @param member who's sending it
   * @param hall the room
   * @param object what's being sent
   * @param recipients ids of who gets it, empty for everyone else inside
   */
  public objectMessage(
    member: Member,
    hall: Hall,
    object: SfsObject,
    recipients: readonly number[] = [],
  ): void {
    if (!hall.members.has(member.id)) return

    const chosen = new Set<number>(recipients)
    const audience = [...this.zone.rooms.witnesses(member, hall)].filter(
      (other: Member): boolean => chosen.size === 0 || chosen.has(other.id),
    )

    this.zone.tell(
      audience,
      GenericMessageResponse.objectMessage(member.id, object),
      member,
    )
  }

  /**
   * Everyone a notice with this target reaches
   * @param mode what kind of target it has
   * @param recipient the user id, room id or group id
   */
  private targets(mode: number, recipient: MessageRecipient | null): Member[] {
    if (mode === MessageRecipientMode.TO_ZONE) {
      return [...this.zone.members.values()]
    }

    if (
      mode === MessageRecipientMode.TO_USER &&
      typeof recipient === 'number'
    ) {
      const member = this.zone.find(recipient)

      return member === null ? [] : [member]
    }

    if (
      mode === MessageRecipientMode.TO_ROOM &&
      typeof recipient === 'number'
    ) {
      return [...(this.zone.hall(recipient)?.members.values() ?? [])]
    }

    if (
      mode !== MessageRecipientMode.TO_GROUP ||
      typeof recipient !== 'string'
    ) {
      return []
    }

    const found = new Set<Member>()
    for (const hall of this.zone.halls.values()) {
      if (hall.room.groupId !== recipient) continue

      for (const member of hall.members.values()) {
        found.add(member)
      }
    }

    return [...found]
  }

  /**
   * Warns, kicks or bans someone the words filter caught
   * @param member who wrote a bad word
   */
  private punish(member: Member): void {
    const words = this.zone.words
    if (words === null || member.leaving) return

    const counters = this.zone.counters
    if (counters === null) {
      this.enforce(member, words, this.judge(member, words))
      return
    }

    void this.count(member, words, counters)
  }

  /**
   * What one more bad word earns by the counts in memory
   * @param member who wrote it
   * @param words the zone's filter
   */
  private judge(member: Member, words: WordsFilter): Sentence {
    member.warnings += 1
    if (member.warnings <= words.warningsBeforeKick) return 'warn'

    const now = Date.now()
    const known = this.kicks.get(member.name)
    const kicks: Kicks =
      known !== undefined && known.until > now
        ? known
        : {
            total: 0,
            until: now + (words.kicksBeforeBanMinutes ?? Infinity) * 60_000,
          }

    kicks.total += 1
    if (kicks.total <= words.kicksBeforeBan) {
      this.kicks.set(member.name, kicks)
      return 'kick'
    }

    this.kicks.delete(member.name)
    return 'ban'
  }

  /**
   * Punishes by the counts in a store
   * @param member who wrote a bad word
   * @param words the zone's filter
   * @param counters where warnings and kicks are counted
   */
  private async count(
    member: Member,
    words: WordsFilter,
    counters: CounterStore,
  ): Promise<void> {
    let sentence: Sentence
    try {
      sentence = await this.tally(member, words, counters)
    } catch (err) {
      this.zone.logger.warn({ err }, 'Counter store failed')
      sentence = this.judge(member, words)
    }

    this.enforce(member, words, sentence)
  }

  /**
   * What one more bad word earns by the counts in a store
   * @param member who wrote it
   * @param words the zone's filter
   * @param counters where warnings and kicks are counted
   */
  private async tally(
    member: Member,
    words: WordsFilter,
    counters: CounterStore,
  ): Promise<Sentence> {
    const offender = this.zone.offender(member)
    const window = (words.kicksBeforeBanMinutes ?? words.banMinutes) * 60_000

    const warnings = offender.counter('swearing:warnings')
    const warned = await counters.hit(warnings, window)
    if (warned <= words.warningsBeforeKick) return 'warn'

    await counters.clear(warnings)

    const kicks = offender.counter('swearing:kicks')
    const kicked = await counters.hit(kicks, window)
    if (kicked <= words.kicksBeforeBan) return 'kick'

    await counters.clear(kicks)
    return 'ban'
  }

  /**
   * Carries out what the words filter decided
   * @param member who wrote a bad word
   * @param words the zone's filter
   * @param sentence what they earned
   */
  private enforce(
    member: Member,
    words: WordsFilter,
    sentence: Sentence,
  ): void {
    if (member.leaving) return

    switch (sentence) {
      case 'warn':
        member.send(
          GenericMessageResponse.moderatorMessage(
            this.zone.server,
            words.warningMessage,
          ),
        )
        break
      case 'kick':
        this.zone.kick(member, words.kickMessage, words.delaySeconds)
        break
      case 'ban':
        void this.zone.ban(
          member,
          words.banMessage,
          words.banMode,
          words.delaySeconds,
          words.banMinutes,
        )
        break
    }
  }
}
