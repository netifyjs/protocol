import type { SfsObject } from '../../data/object/index.ts'

/**
 * Why a request failed, as clients are told
 * @class
 */
export class SfsError {
  /**
   * Key the error code travels under
   */
  public static readonly codeKey: string = 'ec'

  /**
   * Key the message parameters travel under
   */
  public static readonly paramsKey: string = 'ep'

  /**
   * Index into the client's table of error messages
   */
  public readonly code: number

  /**
   * Values the client puts into the message, in order
   */
  public readonly params: readonly string[]

  /**
   * @param code index into the client's table of error messages
   * @param params values the client puts into the message, in order
   */
  private constructor(code: number, params: readonly string[]) {
    this.code = code
    this.params = params
  }

  /**
   * An error
   * @param code index into the client's table of error messages
   * @param params values the client puts into the message, in order
   */
  public static of(code: number, params: readonly string[] = []): SfsError {
    return new SfsError(code, params)
  }

  /**
   * The error a response carries, or null
   * @param params a response's parameters
   */
  public static read(params: SfsObject): SfsError | null {
    const code = params.getShort(SfsError.codeKey)
    if (code === null) return null

    return new SfsError(
      code,
      params.getUtfStringArray(SfsError.paramsKey) ?? [],
    )
  }

  /**
   * Puts the error into a response
   * @param params a response's parameters
   */
  public write(params: SfsObject): void {
    params
      .putShort(SfsError.codeKey, this.code)
      .putUtfStringArray(SfsError.paramsKey, this.params)
  }
}
