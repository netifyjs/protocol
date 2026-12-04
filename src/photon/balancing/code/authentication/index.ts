/**
 * Providers a client can authenticate against
 */
export const CustomAuthenticationType = {
  /**
   * The game's own service
   */
  CUSTOM: 0,

  /**
   * Steam
   */
  STEAM: 1,

  /**
   * Facebook
   */
  FACEBOOK: 2,

  /**
   * Oculus
   */
  OCULUS: 3,

  /**
   * PlayStation 4
   */
  PLAYSTATION_4: 4,

  /**
   * Xbox
   */
  XBOX: 5,

  /**
   * Viveport
   */
  VIVEPORT: 10,

  /**
   * Nintendo Switch
   */
  NINTENDO_SWITCH: 11,

  /**
   * PlayStation 5
   */
  PLAYSTATION_5: 12,

  /**
   * Epic
   */
  EPIC: 13,

  /**
   * Facebook Gaming
   */
  FACEBOOK_GAMING: 15,

  /**
   * No provider
   */
  NONE: 255,
} as const

/**
 * One of the authentication providers
 */
export type CustomAuthenticationTypeId =
  (typeof CustomAuthenticationType)[keyof typeof CustomAuthenticationType]

/**
 * What an authentication service answers
 */
export const CustomAuthenticationResult = {
  /**
   * More steps needed, with data for the client
   */
  DATA: 0,

  /**
   * Accepted
   */
  OK: 1,

  /**
   * Rejected
   */
  FAILED: 2,

  /**
   * The request made no sense
   */
  PARAMETER_INVALID: 3,
} as const

/**
 * One of the authentication service results
 */
export type CustomAuthenticationResultId =
  (typeof CustomAuthenticationResult)[keyof typeof CustomAuthenticationResult]
