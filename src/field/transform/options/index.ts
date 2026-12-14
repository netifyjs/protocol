/**
 * How a transformed field turns wire values into packet values and back
 */
export type TransformOptions<W, T> = {
  /**
   * Turns what came off the wire into the packet's value
   * @param wire a value the inner field accepted
   */
  decode(wire: W): T

  /**
   * Turns the packet's value into what goes on the wire
   * @param value what the packet holds
   */
  encode(value: T): W
}
