/**
 * What a raised event does to the room's event cache
 */
export const EventCaching = {
  /**
   * Leaves the cache alone
   */
  DO_NOT_CACHE: 0,

  /**
   * Merges into the sender's cached event of that code
   */
  MERGE_CACHE: 1,

  /**
   * Replaces the sender's cached event of that code
   */
  REPLACE_CACHE: 2,

  /**
   * Drops the sender's cached event of that code
   */
  REMOVE_CACHE: 3,

  /**
   * Appends to the room cache under the sender
   */
  ADD_TO_ROOM_CACHE: 4,

  /**
   * Appends to the room cache under actor 0
   */
  ADD_TO_ROOM_CACHE_GLOBAL: 5,

  /**
   * Removes matching events from the room cache
   */
  REMOVE_FROM_ROOM_CACHE: 6,

  /**
   * Removes cached events of actors who are gone
   */
  REMOVE_FROM_ROOM_CACHE_FOR_ACTORS_LEFT: 7,

  /**
   * Starts a new cache slice
   */
  SLICE_INCREASE_INDEX: 10,

  /**
   * Moves to a given cache slice
   */
  SLICE_SET_INDEX: 11,

  /**
   * Throws away one cache slice
   */
  SLICE_PURGE_INDEX: 12,

  /**
   * Throws away every slice up to one
   */
  SLICE_PURGE_UP_TO_INDEX: 13,
} as const

/**
 * One of the caching options
 */
export type EventCachingId = (typeof EventCaching)[keyof typeof EventCaching]
