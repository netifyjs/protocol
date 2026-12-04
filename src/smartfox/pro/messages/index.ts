/**
 * Every text a zone sends to a client
 */
export type ZoneMessages = {
  /**
   * Login with a zone name nobody set up
   */
  readonly zoneMissing: string

  /**
   * Login into a zone with no space
   */
  readonly zoneFull: string

  /**
   * Login with no name where guests aren't allowed
   */
  readonly nameMissing: string

  /**
   * Login with a name someone online has
   */
  readonly nameTaken: string

  /**
   * Login with a name that's too long or has a listed word
   */
  readonly nameRefused: string

  /**
   * Login from a banned name or address
   */
  readonly banned: string

  /**
   * Login while the ban store is down
   */
  readonly unavailable: string

  /**
   * Second login on one connection
   */
  readonly alreadyLoggedIn: string

  /**
   * Request that needs a login first
   */
  readonly notLoggedIn: string

  /**
   * Join of a room that doesn't exist
   */
  readonly roomMissing: string

  /**
   * Join of a room with no space
   */
  readonly roomFull: string

  /**
   * Join with the wrong password
   */
  readonly passwordWrong: string

  /**
   * Join of a room the user is already in
   */
  readonly alreadyInRoom: string

  /**
   * Automatic join with every room full
   */
  readonly noRoomFree: string

  /**
   * New room with no name
   */
  readonly roomNameMissing: string

  /**
   * New room with a name another room has
   */
  readonly roomNameTaken: string

  /**
   * New room with a name that's too long or has a listed word
   */
  readonly roomNameRefused: string

  /**
   * New room from a user who made too many
   */
  readonly roomLimit: string

  /**
   * Buddy add with no name
   */
  readonly buddyMissing: string

  /**
   * Buddy add of the user's own name
   */
  readonly buddySelf: string

  /**
   * Buddy add on a full list
   */
  readonly buddyListFull: string
}

/**
 * Texts a zone sends unless the config replaces them
 */
export const defaultMessages: ZoneMessages = {
  zoneMissing: 'Zone is missing',
  zoneFull: 'Zone is full',
  nameMissing: 'Name is missing',
  nameTaken: 'Name is taken',
  nameRefused: 'Name is not allowed',
  banned: 'You are banned',
  unavailable: 'Login is unavailable',
  alreadyLoggedIn: 'Already logged in',
  notLoggedIn: 'Not logged in',
  roomMissing: 'Room is missing',
  roomFull: 'Room is full',
  passwordWrong: 'Password is wrong',
  alreadyInRoom: 'Already in the room',
  noRoomFree: 'No room is free',
  roomNameMissing: 'Room name is missing',
  roomNameTaken: 'Room name is taken',
  roomNameRefused: 'Room name is not allowed',
  roomLimit: 'Too many rooms',
  buddyMissing: 'Buddy name is missing',
  buddySelf: 'Buddy is yourself',
  buddyListFull: 'Buddy list is full',
}
