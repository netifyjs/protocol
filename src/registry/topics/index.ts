/**
 * Shard link topic names derived from a registry topic prefix
 * @class
 */
export class RegistryTopics {
  /**
   * Link topic carrying a shard's full online user id list
   */
  public readonly sessions: string

  /**
   * Link topic carrying a single user register or unregister update
   */
  public readonly change: string

  /**
   * Link topic used to swap online user id lists with another shard
   */
  public readonly sync: string

  /**
   * Link topic carrying duplicate-login eviction commands
   */
  public readonly evict: string

  /**
   * Link topic carrying explicit remote kick commands
   */
  public readonly kick: string

  /**
   * Link topic carrying framed direct packet bytes
   */
  public readonly data: string

  /**
   * @param prefix shard link topic prefix
   */
  public constructor(prefix: string) {
    this.sessions = `${prefix}sessions`
    this.change = `${prefix}change`
    this.sync = `${prefix}sync`
    this.evict = `${prefix}evict`
    this.kick = `${prefix}kick`
    this.data = `${prefix}data`
  }
}
