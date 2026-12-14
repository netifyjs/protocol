/**
 * Inline check and JSON snippet for one field
 */
export type FieldSnippet = {
  /**
   * Validation statement
   */
  readonly check: string

  /**
   * JSON value expression
   */
  readonly emit: string
}
