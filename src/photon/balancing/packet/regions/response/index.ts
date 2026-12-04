import { ErrorCode } from '../../../code/error/index.ts'
import { ReplyAdapter } from '../../reply/index.ts'

/**
 * The regions a game can use with their Master addresses, or why not
 * @class
 */
export class GetRegionsResponse extends ReplyAdapter {
  /**
   * Region codes
   */
  public readonly regions: readonly string[]

  /**
   * Master address of each region
   */
  public readonly addresses: readonly string[]

  /**
   * @param returnCode zero for success
   * @param debugMessage what went wrong in words, or null
   * @param regions region codes
   * @param addresses master address of each region
   */
  private constructor(
    returnCode: number,
    debugMessage: string | null,
    regions: readonly string[],
    addresses: readonly string[],
  ) {
    super(returnCode, debugMessage)

    this.regions = regions
    this.addresses = addresses
  }

  /**
   * A list of regions
   * @param regions region codes
   * @param addresses Master address of each region
   */
  public static success(
    regions: readonly string[],
    addresses: readonly string[],
  ): GetRegionsResponse {
    return new GetRegionsResponse(ErrorCode.OK, null, regions, addresses)
  }

  /**
   * A list the server refused to give
   * @param returnCode error code
   * @param debugMessage what went wrong in words
   */
  public static failure(
    returnCode: number,
    debugMessage: string | null,
  ): GetRegionsResponse {
    return new GetRegionsResponse(returnCode, debugMessage, [], [])
  }
}
