import type { User } from '../../user/index.ts'
import type { Zone } from '../../zone/index.ts'
import { ChatHandler } from '../chat/index.ts'

/**
 * Chat for zones that count lines in a counter store
 * @class
 */
export class SharedChatHandler extends ChatHandler {
  /**
   * A chat line ready to send, or null
   * @param zone where it was said
   * @param user who wrote it
   * @param text what they wrote
   */
  protected override async speech(
    zone: Zone,
    user: User,
    text: string,
  ): Promise<string | null> {
    const flood = zone.flood
    if (flood?.shared === true && (await zone.floods(user, text))) {
      await zone.discipline(user, flood.escalation)
      return null
    }

    return super.speech(zone, user, text)
  }
}
