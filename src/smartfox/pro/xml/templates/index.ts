import type { TNode } from 'txml'

/**
 * Parses XML into its top level nodes
 */
export type XmlParser = (text: string) => readonly (TNode | string)[]

/**
 * A parsed message with one CDATA section left open
 */
export type Template = {
  /**
   * Top level nodes of the message
   */
  readonly nodes: readonly (TNode | string)[]

  /**
   * The element the CDATA section sits in
   */
  readonly hole: TNode
}

/**
 * A message read through a template
 */
export type Filled = {
  /**
   * The parsed message around the CDATA section
   */
  readonly template: Template

  /**
   * What the CDATA section held
   */
  readonly text: string
}

/**
 * Remembers the markup around a message's CDATA section, parsed once
 * @class
 */
export class XmlTemplates {
  /**
   * Stands in for the CDATA text of a template
   */
  public static readonly MARK: string = '\u0000cdata\u0000'

  /**
   * How a CDATA section starts
   */
  private static readonly OPEN: string = '<![CDATA['

  /**
   * How a CDATA section ends
   */
  private static readonly CLOSE: string = ']]>'

  /**
   * Longest markup kept, in characters
   */
  private static readonly longest: number = 512

  /**
   * Most templates kept
   */
  private static readonly most: number = 1024

  /**
   * Templates by their markup, null for markup that can't be one
   */
  private readonly known: Map<string, Template | null>

  /**
   * Parses markup seen for the first time
   */
  private readonly parser: XmlParser

  /**
   * @param parser parses markup seen for the first time
   */
  public constructor(parser: XmlParser) {
    this.known = new Map<string, Template | null>()
    this.parser = parser
  }

  /**
   * A message read through the template for its markup, or null
   * @param text one XML message
   */
  public match(text: string): Filled | null {
    const start = text.indexOf(XmlTemplates.OPEN)
    if (start < 0) return null

    const from = start + XmlTemplates.OPEN.length
    const end = text.indexOf(XmlTemplates.CLOSE, from)
    const after = end + XmlTemplates.CLOSE.length
    if (end < 0 || text.includes(XmlTemplates.OPEN, after)) return null
    if (text.length - (end - from) > XmlTemplates.longest) return null

    const markup = `${text.slice(0, from)}${XmlTemplates.MARK}${text.slice(end)}`
    const template = this.known.get(markup) ?? this.learn(markup)

    return template === null ? null : { template, text: text.slice(from, end) }
  }

  /**
   * Parses markup and keeps what came of it
   * @param markup a message with the mark as its CDATA text
   */
  private learn(markup: string): Template | null {
    if (this.known.has(markup)) return null
    if (this.known.size >= XmlTemplates.most) this.known.clear()

    const template = this.template(markup)
    this.known.set(markup, template)

    return template
  }

  /**
   * The template for some markup, or null
   * @param markup a message with the mark as its CDATA text
   */
  private template(markup: string): Template | null {
    let nodes: readonly (TNode | string)[]
    try {
      nodes = this.parser(markup)
    } catch {
      return null
    }

    const holes: TNode[] = []
    const strays = XmlTemplates.survey(nodes, holes)
    const hole = holes[0]

    return strays > 0 || holes.length !== 1 || hole === undefined
      ? null
      : { nodes, hole }
  }

  /**
   * Collects the elements holding the mark and counts marks found anywhere else
   * @param nodes where to look
   * @param holes where the elements go
   */
  private static survey(
    nodes: readonly (TNode | string)[],
    holes: TNode[],
  ): number {
    let strays = 0

    for (const node of nodes) {
      if (typeof node === 'string') {
        if (node.includes(XmlTemplates.MARK)) strays += 1
        continue
      }

      const inner: (TNode | string)[] = []
      for (const child of node.children) {
        if (child === XmlTemplates.MARK) holes.push(node)
        else inner.push(child)
      }

      strays += XmlTemplates.survey(inner, holes)
    }

    return strays
  }
}
