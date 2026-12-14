/**
 * Inline check and XML snippet for one field
 */
export type XmlFieldSnippet = {
  /**
   * Validation statement
   */
  readonly check: string

  /**
   * XML content expression
   */
  readonly emit: string
}
