/* eslint-disable @typescript-eslint/no-extraneous-class */
import { Cluster, type ShardLink } from '@netifyjs/netify'

/**
 * Checks a server's workers can share what they need to
 * @class
 */
export class Layout {
  /**
   * Why a server can't start in this layout, or null
   * @param link the shard link it was given, null for workers kept apart on purpose
   */
  public static refusal(link: ShardLink | null | undefined): string | null {
    const workers = Cluster.workerCount ?? 1
    if (link === undefined && workers > 1) return 'Link is missing'
    if (link?.isOpen === false) return 'Link is closed'

    return null
  }

  /**
   * Throws for a layout that would split a server's state
   * @param link the shard link it was given, null for workers kept apart on purpose
   */
  public static check(link: ShardLink | null | undefined): void {
    const reason = Layout.refusal(link)
    if (reason !== null) throw new Error(reason)
  }
}
