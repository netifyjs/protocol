/**
 * Checks every own field against its schema rules
 */
export type SchemaCheck = (packet: object) => string | null
