import { DecoderError } from '@netifyjs/netify'
import { parse, type ParseOptions, type TNode } from 'txml'

import { Entities } from '../../entity/index.ts'
import { XmlTemplates } from '../templates/index.ts'

/**
 * Reads one XML element and hands out readers for its children
 * @class
 */
export class XmlReader {
  /**
   * Keeps whitespace and treats no tag as special
   */
  private static readonly options: ParseOptions = {
    /**
     * No HTML style void tags
     */
    selfClosingTags: [],
    /**
     * Chat text keeps its spaces
     */
    keepWhitespace: true,
  }

  /**
   * Shared by every reader
   */
  private static readonly entities: Entities = new Entities()

  /**
   * Markup already parsed around a CDATA section
   */
  private static readonly templates: XmlTemplates = new XmlTemplates(
    (text: string): readonly (TNode | string)[] =>
      parse(text, XmlReader.options),
  )

  /**
   * Stands in for an element that isn't there
   */
  private static readonly absent: XmlReader = new XmlReader(null, null, '')

  /**
   * The element being read, or null
   */
  private readonly node: TNode | null

  /**
   * The element whose CDATA text is kept apart, or null
   */
  private readonly hole: TNode | null

  /**
   * The CDATA text kept apart
   */
  private readonly filling: string

  /**
   * @param node the element being read, or null
   * @param hole the element whose CDATA text is kept apart, or null
   * @param filling the CDATA text kept apart
   */
  private constructor(node: TNode | null, hole: TNode | null, filling: string) {
    this.node = node
    this.hole = hole
    this.filling = filling
  }

  /**
   * A reader over the first element in some XML, or null
   * @param text one XML message
   */
  public static parse(text: string): XmlReader | null {
    const filled = XmlReader.templates.match(text)
    if (filled !== null) {
      return XmlReader.first(
        filled.template.nodes,
        filled.template.hole,
        filled.text,
      )
    }

    let nodes: readonly (TNode | string)[]
    try {
      nodes = parse(text, XmlReader.options)
    } catch (cause) {
      throw new DecoderError('Invalid XML', { cause })
    }

    return XmlReader.first(nodes, null, '')
  }

  /**
   * A reader over the first element among some nodes, or null
   * @param nodes top level nodes of a message
   * @param hole the element whose CDATA text is kept apart, or null
   * @param filling the CDATA text kept apart
   */
  private static first(
    nodes: readonly (TNode | string)[],
    hole: TNode | null,
    filling: string,
  ): XmlReader | null {
    for (const node of nodes) {
      if (typeof node !== 'string') return new XmlReader(node, hole, filling)
    }

    return null
  }

  /**
   * Tag name, empty for a missing element
   */
  public get name(): string {
    return this.node === null ? '' : this.node.tagName
  }

  /**
   * True if the element wasn't in the message
   */
  public get missing(): boolean {
    return this.node === null
  }

  /**
   * The first child with a tag name, or a reader that reads as empty
   * @param name tag to look for
   */
  public child(name: string): XmlReader {
    if (this.node === null) return XmlReader.absent

    for (const child of this.node.children) {
      if (typeof child !== 'string' && child.tagName === name) {
        return new XmlReader(child, this.hole, this.filling)
      }
    }

    return XmlReader.absent
  }

  /**
   * Every child with a tag name
   * @param name tag to look for
   */
  public children(name: string): XmlReader[] {
    const found: XmlReader[] = []
    if (this.node === null) return found

    for (const child of this.node.children) {
      if (typeof child !== 'string' && child.tagName === name) {
        found.push(new XmlReader(child, this.hole, this.filling))
      }
    }

    return found
  }

  /**
   * Every child element, whatever its tag
   */
  public elements(): XmlReader[] {
    const found: XmlReader[] = []
    if (this.node === null) return found

    for (const child of this.node.children) {
      if (typeof child !== 'string')
        found.push(new XmlReader(child, this.hole, this.filling))
    }

    return found
  }

  /**
   * The element's own text, CDATA sections joined
   */
  public text(): string {
    if (this.node === null) return ''

    const held = this.node === this.hole
    let text = ''
    for (const child of this.node.children) {
      if (typeof child !== 'string') continue
      text += held && child === XmlTemplates.MARK ? this.filling : child
    }

    return text
  }

  /**
   * The element's text with entities turned back into characters
   */
  public decoded(): string {
    return XmlReader.entities.decode(this.text())
  }

  /**
   * An attribute as text, empty if it's missing
   * @param name attribute to read
   */
  public attribute(name: string): string {
    const value = this.node?.attributes[name]
    if (value === undefined || value === null) return ''

    return XmlReader.entities.decode(value)
  }

  /**
   * An attribute as a number
   * @param name attribute to read
   * @param fallback used for a missing or malformed value
   */
  public integer(name: string, fallback: number): number {
    const value = this.node?.attributes[name]
    if (value === undefined || value === null || value === '') return fallback

    const number = Number(value)
    return Number.isFinite(number) ? number : fallback
  }

  /**
   * Whether an attribute holds the 1 that means true
   * @param name attribute to read
   */
  public flag(name: string): boolean {
    return this.node?.attributes[name] === '1'
  }
}
