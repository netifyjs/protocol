/**
 * How far a connection has got with entering a room
 */
export const JoinStage = {
  /**
   * Not in a room and not on the way into one
   */
  CONNECTED: 0,

  /**
   * The room is being found or made
   */
  CREATING_OR_LOADING_GAME: 1,

  /**
   * The request is being read
   */
  CONVERTING_PARAMS: 2,

  /**
   * The cache slice is being looked up
   */
  CHECKING_CACHE_SLICE: 3,

  /**
   * The actor is being added
   */
  ADDING_ACTOR: 4,

  /**
   * Checks that follow the new actor
   */
  CHECK_AFTER_JOIN_PARAMS: 5,

  /**
   * Actor properties are being stored
   */
  APPLY_ACTOR_PROPERTIES: 6,

  /**
   * Last step before the join counts
   */
  BEFORE_JOIN_COMPLETE: 7,

  /**
   * The response is being put together
   */
  GETTING_USER_RESPONSE: 8,

  /**
   * The response is on its way
   */
  SENDING_USER_RESPONSE: 9,

  /**
   * Join and cached events are going out
   */
  PUBLISHING_EVENTS: 10,

  /**
   * Every event of the join went out
   */
  EVENTS_PUBLISHED: 11,

  /**
   * In the room
   */
  COMPLETE: 12,
} as const

/**
 * One of the join stages
 */
export type JoinStageId = (typeof JoinStage)[keyof typeof JoinStage]
