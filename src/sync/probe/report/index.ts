/**
 * An entity class and its fields
 */
export type ProbedKind = {
  /**
   * Number on the wire
   */
  readonly number: number

  /**
   * Name of the class
   */
  readonly name: string

  /**
   * Field names in wire order
   */
  readonly fields: readonly string[]
}

/**
 * What a class of entities costs a second
 */
export type ProbedCost = {
  /**
   * Number of the class
   */
  readonly kind: number

  /**
   * Bytes in all
   */
  readonly bytes: number

  /**
   * Bytes of each field in wire order
   */
  readonly fields: readonly number[]

  /**
   * Times one came into view
   */
  readonly enters: number

  /**
   * Times one changed in view
   */
  readonly updates: number
}

/**
 * What one entity costs a second
 */
export type ProbedWeight = {
  /**
   * Its id
   */
  readonly id: number

  /**
   * Number of its class
   */
  readonly kind: number

  /**
   * Bytes in all
   */
  readonly bytes: number
}

/**
 * Where a view's bytes went in a second
 */
export type ProbedCosts = {
  /**
   * Classes, largest first
   */
  readonly kinds: readonly ProbedCost[]

  /**
   * Bytes spent on things going out of view
   */
  readonly leaves: number

  /**
   * Entities that cost the most, largest first
   */
  readonly heaviest: readonly ProbedWeight[]
}

/**
 * How one player is doing
 */
export type ProbedPlayer = {
  /**
   * Number the probe knows them by
   */
  readonly key: number

  /**
   * What to call them
   */
  readonly name: string

  /**
   * Id of the entity their view follows, or null
   */
  readonly entity: number | null

  /**
   * How they're connected
   */
  readonly link: 'tcp' | 'websocket' | 'udp'

  /**
   * Entities they see
   */
  readonly sees: number

  /**
   * Bytes of entity changes a second
   */
  readonly bytes: number

  /**
   * Frames a second
   */
  readonly frames: number

  /**
   * Round trip in ms, or null
   */
  readonly rtt: number | null

  /**
   * Bytes or packets still waiting to go out
   */
  readonly waiting: number
}

/**
 * Numbers for the last second
 */
export type ProbedStats = {
  /**
   * How long each tick took in ms
   */
  readonly ticks: readonly number[]

  /**
   * Ticks a second
   */
  readonly rate: number

  /**
   * Everyone watching the world
   */
  readonly players: readonly ProbedPlayer[]

  /**
   * One in how many frames the costs were read from, roughly
   */
  readonly sampled: number

  /**
   * Costs over every player
   */
  readonly costs: ProbedCosts

  /**
   * Costs for the picked player, or null
   */
  readonly focus: ProbedCosts | null
}

/**
 * Where the picked player looks from
 */
export type ProbedView = {
  /**
   * Position on the first axis
   */
  readonly x: number

  /**
   * Position on the second axis
   */
  readonly y: number

  /**
   * How far they see
   */
  readonly range: number
}

/**
 * The picked entity right now
 */
export type ProbedEntity = {
  /**
   * Its id
   */
  readonly id: number

  /**
   * Number of its class
   */
  readonly kind: number

  /**
   * Fields as text in wire order
   */
  readonly values: readonly string[]

  /**
   * How many players see it
   */
  readonly seen: number
}

/**
 * The world right now
 */
export type ProbedWorld = {
  /**
   * How many entities it has
   */
  readonly size: number

  /**
   * Id, class, x and y of each entity on the map in turn
   */
  readonly places: readonly number[]

  /**
   * Ids the picked player sees
   */
  readonly visible: readonly number[]

  /**
   * Where the picked player looks from, or null
   */
  readonly view: ProbedView | null

  /**
   * The picked entity, or null
   */
  readonly entity: ProbedEntity | null
}
