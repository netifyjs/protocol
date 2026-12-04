/**
 * Event codes PUN raises
 */
export const PunEvent = {
  /**
   * A remote procedure call on a view
   */
  RPC: 200,

  /**
   * View updates that may get lost
   */
  SEND_SERIALIZE: 201,

  /**
   * A new networked object
   */
  INSTANTIATION: 202,

  /**
   * The master client asks someone to leave
   */
  CLOSE_CONNECTION: 203,

  /**
   * A networked object is gone
   */
  DESTROY: 204,

  /**
   * Never sent
   */
  REMOVE_CACHED_RPCS: 205,

  /**
   * View updates that must arrive
   */
  SEND_SERIALIZE_RELIABLE: 206,

  /**
   * A player's objects are gone
   */
  DESTROY_PLAYER: 207,

  /**
   * PUN Classic picks a master client
   */
  ASSIGN_MASTER: 208,

  /**
   * Someone wants to own a view
   */
  OWNERSHIP_REQUEST: 209,

  /**
   * A view changes owner
   */
  OWNERSHIP_TRANSFER: 210,

  /**
   * Never sent
   */
  VACANT_VIEW_IDS: 211,

  /**
   * The master client tells a joiner who owns what
   */
  OWNERSHIP_UPDATE: 212,
} as const

/**
 * One of the PUN event codes
 */
export type PunEventId = (typeof PunEvent)[keyof typeof PunEvent]

/**
 * Who an RPC is meant for
 */
export const RpcTarget = {
  /**
   * Everyone, the sender runs it at once
   */
  ALL: 0,

  /**
   * Everyone but the sender
   */
  OTHERS: 1,

  /**
   * The master client
   */
  MASTER_CLIENT: 2,

  /**
   * Everyone, and whoever joins later
   */
  ALL_BUFFERED: 3,

  /**
   * Everyone but the sender, and whoever joins later
   */
  OTHERS_BUFFERED: 4,

  /**
   * Everyone, the sender included, in server order
   */
  ALL_VIA_SERVER: 5,

  /**
   * Everyone in server order, and whoever joins later
   */
  ALL_BUFFERED_VIA_SERVER: 6,
} as const

/**
 * One of the RPC targets
 */
export type RpcTargetId = (typeof RpcTarget)[keyof typeof RpcTarget]

/**
 * How a view sends its state
 */
export const ViewSynchronization = {
  /**
   * Nothing is sent
   */
  OFF: 0,

  /**
   * Changed values, reliably
   */
  RELIABLE_DELTA_COMPRESSED: 1,

  /**
   * Everything, every tick
   */
  UNRELIABLE: 2,

  /**
   * Everything, while something changes
   */
  UNRELIABLE_ON_CHANGE: 3,
} as const

/**
 * One of the view synchronisation modes
 */
export type ViewSynchronizationId =
  (typeof ViewSynchronization)[keyof typeof ViewSynchronization]

/**
 * Whether a view can change owner
 */
export const OwnershipOption = {
  /**
   * Never
   */
  FIXED: 0,

  /**
   * Anyone can take it
   */
  TAKEOVER: 1,

  /**
   * The owner has to agree
   */
  REQUEST: 2,
} as const

/**
 * One of the ownership options
 */
export type OwnershipOptionId =
  (typeof OwnershipOption)[keyof typeof OwnershipOption]

/**
 * Byte keys of an RPC's Hashtable
 */
export const RpcKey = {
  /**
   * View the call is for
   */
  VIEW_ID: 0,

  /**
   * Level prefix of the view
   */
  PREFIX: 1,

  /**
   * Server time the call was sent at
   */
  TIMESTAMP: 2,

  /**
   * Name of the method
   */
  METHOD: 3,

  /**
   * Arguments of the call
   */
  ARGUMENTS: 4,

  /**
   * Index of the method in the shared RPC list
   */
  SHORTCUT: 5,
} as const

/**
 * Byte keys of an instantiation's Hashtable
 */
export const InstantiationKey = {
  /**
   * Name of the prefab
   */
  PREFAB: 0,

  /**
   * Where the object starts
   */
  POSITION: 1,

  /**
   * How the object is turned
   */
  ROTATION: 2,

  /**
   * Interest group of the object
   */
  GROUP: 3,

  /**
   * Ids of every view on the prefab
   */
  VIEW_IDS: 4,

  /**
   * Data the game attached
   */
  DATA: 5,

  /**
   * Server time the object was made at
   */
  TIMESTAMP: 6,

  /**
   * Id of the first view, which names the object
   */
  INSTANTIATION_ID: 7,

  /**
   * Level prefix of the object
   */
  PREFIX: 8,
} as const

/**
 * Custom property keys PUN and its utility scripts set
 */
export const PunProperty = {
  /**
   * Room: the scene everyone loads
   */
  CURRENT_SCENE: 'curScn',

  /**
   * Room: declared for async scene loading, never set
   */
  CURRENT_SCENE_LOAD_ASYNC: 'curScnLa',

  /**
   * Player: team of the old teams helper
   */
  TEAM: 'team',

  /**
   * Player: team code of the teams manager
   */
  TEAM_CODE: '_pt',

  /**
   * Player: number from player numbering
   */
  PLAYER_NUMBER: 'pNr',

  /**
   * Player: score
   */
  SCORE: 'score',

  /**
   * Room: server time a countdown started at
   */
  START_TIME: 'StartTime',

  /**
   * Room: current turn
   */
  TURN: 'Turn',

  /**
   * Room: server time the turn started at
   */
  TURN_START: 'TStart',

  /**
   * Room: turn an actor finished, followed by the actor number
   */
  FINISHED_TURN_PREFIX: 'FToA',
} as const

/**
 * Custom events of PUN's turn manager
 */
export const PunTurnEvent = {
  /**
   * A move within a turn
   */
  MOVE: 1,

  /**
   * The move that ends a player's turn
   */
  FINAL_MOVE: 2,
} as const

/**
 * Teams of PUN's old teams helper
 */
export const PunTeam = {
  /**
   * No team
   */
  NONE: 0,

  /**
   * Red
   */
  RED: 1,

  /**
   * Blue
   */
  BLUE: 2,
} as const

/**
 * Numbers PUN counts with
 */
export const PunLimit = {
  /**
   * View ids one actor owns, sub id 0 left out
   */
  MAX_VIEW_IDS: 1000,

  /**
   * Slots in one view update event, two of them the header
   */
  OBJECTS_IN_ONE_UPDATE: 20,

  /**
   * Slots in one view update event of PUN Classic
   */
  OBJECTS_IN_ONE_UPDATE_CLASSIC: 10,

  /**
   * First Hashtable key of a view entry in PUN Classic
   */
  CLASSIC_FIRST_ENTRY: 10,
} as const
