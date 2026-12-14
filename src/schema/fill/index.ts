/**
 * Copies field values onto a packet being built
 */
export type SchemaFill = (
  target: object,
  values: Readonly<Record<string, unknown>>,
) => void
