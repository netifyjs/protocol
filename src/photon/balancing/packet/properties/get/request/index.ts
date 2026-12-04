import type { PhotonValue } from '../../../../../binary/value/index.ts'
import { PacketAdapter } from '../../../adapter/index.ts'

/**
 * Asks for room or actor properties
 * @class
 */
export class GetPropertiesRequest extends PacketAdapter {
  /**
   * One of the property type flags, or null
   */
  public readonly kinds: number | null

  /**
   * Actor numbers to report on, or null
   */
  public readonly actors: readonly number[] | null

  /**
   * Actor property keys to report, or null
   */
  public readonly actorProperties: readonly PhotonValue[] | null

  /**
   * Room property keys to report, or null
   */
  public readonly gameProperties: readonly PhotonValue[] | null

  /**
   * @param kinds one of the property type flags, or null
   * @param actors actor numbers to report on, or null
   * @param actorProperties actor property keys to report, or null
   * @param gameProperties room property keys to report, or null
   */
  private constructor(
    kinds: number | null,
    actors: readonly number[] | null,
    actorProperties: readonly PhotonValue[] | null,
    gameProperties: readonly PhotonValue[] | null,
  ) {
    super()

    this.kinds = kinds
    this.actors = actors
    this.actorProperties = actorProperties
    this.gameProperties = gameProperties
  }

  /**
   * A request for some properties
   * @param kinds one of the property type flags, or null
   * @param actors actor numbers to report on, or null
   * @param actorProperties actor property keys to report, or null
   * @param gameProperties room property keys to report, or null
   */
  public static of(
    kinds: number | null = null,
    actors: readonly number[] | null = null,
    actorProperties: readonly PhotonValue[] | null = null,
    gameProperties: readonly PhotonValue[] | null = null,
  ): GetPropertiesRequest {
    return new GetPropertiesRequest(
      kinds,
      actors,
      actorProperties,
      gameProperties,
    )
  }
}
