/**
 * Builds doubles from their two halves in compiled readers
 * @class
 */
export class DoubleWords {
  /**
   * What each exponent multiplies a 53 bit whole number by
   */
  public static readonly scales: Float64Array = Float64Array.from<number>(
    { length: 2048 },
    (_, exponent: number): number => 2 ** (exponent - 1075),
  )

  /**
   * Only static helpers
   */
  private constructor() {
    return
  }

  /**
   * Statements turning two signed 32 bit halves into a double
   * @param high expression for the top half
   * @param low expression for the bottom half
   * @param target variable to fill
   */
  public static emit(high: string, low: string, target: string): string {
    return [
      '{',
      `const dh = ${high}`,
      `const dl = ${low}`,
      'const de = (dh >>> 20) & 0x7ff',
      'if (de !== 0 && de !== 0x7ff) {',
      'const dm = (0x10000000000000 + (dh & 0xfffff) * 0x100000000 + (dl >>> 0)) * doubles[de]',
      `${target} = dh < 0 ? -dm : dm`,
      '} else {',
      'su32[1] = dh',
      'su32[0] = dl',
      `${target} = sf64[0]`,
      '}',
      '}',
    ].join('\n')
  }
}
