/**
 * What a field takes on binary wires
 */
export type BinaryTrait = {
  /**
   * Fewest bytes it takes, nothing for custom fields
   */
  readonly least: number

  /**
   * Fewest bytes it takes, one for custom fields
   */
  readonly counted: number

  /**
   * Most bytes it takes, or null
   */
  readonly most: number | null

  /**
   * Whether its size is known exactly before it's written
   */
  readonly exact: boolean
}
