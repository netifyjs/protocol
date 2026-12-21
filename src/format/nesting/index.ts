/**
 * Source for one nested packet
 */
type NestedBody = {
  /**
   * Number its variables carry
   */
  readonly id: number

  /**
   * Its statements
   */
  source: string
}

/**
 * Writes a nested packet's statements from its number
 */
export type NestedBuild = (id: number) => readonly string[]

/**
 * Compiles small nested packets in place and the rest as functions
 * @class
 */
export class Nesting {
  /**
   * Characters of source nested packets can fill in place
   */
  private static readonly roomy: number = 16 * 1024

  /**
   * A line standing in for a nested packet
   */
  private static readonly mark: RegExp = /^@(read|write) (\d+) (.+)$/gm

  /**
   * Bodies by packet class or variant
   */
  private readonly bodies: Map<unknown, NestedBody>

  /**
   * Bodies in number order
   */
  private readonly ordered: NestedBody[]

  /**
   * Starts with nothing nested
   */
  public constructor() {
    this.bodies = new Map<unknown, NestedBody>()
    this.ordered = []
  }

  /**
   * Line reading a nested packet into a variable
   * @param owner packet class or variant
   * @param value variable to fill
   * @param build writes the statements that set `made`
   */
  public read(owner: unknown, value: string, build: NestedBuild): string {
    return `@read ${String(this.add(owner, build))} ${value}`
  }

  /**
   * Line writing the nested packet a variable holds
   * @param owner packet class or variant
   * @param value variable holding it
   * @param build writes the statements that send `packet`
   */
  public write(owner: unknown, value: string, build: NestedBuild): string {
    return `@write ${String(this.add(owner, build))} ${value}`
  }

  /**
   * Number a nested packet's variables carry, or null
   * @param owner packet class or variant
   */
  public numberOf(owner: unknown): number | null {
    return this.bodies.get(owner)?.id ?? null
  }

  /**
   * Fills in every nested packet
   * @param steps statements of the outer packet
   */
  public settle(steps: readonly string[]): string {
    const source = steps.join('\n')
    if (this.room(source, Nesting.roomy, 0) >= 0) return this.inline(source)

    const kinds = new Map<number, string>()
    for (const text of [source, ...this.ordered.map((body) => body.source)]) {
      for (const [, kind = '', id = ''] of text.matchAll(Nesting.mark)) {
        kinds.set(Number(id), kind)
      }
    }

    const functions = this.ordered.map((body: NestedBody): string =>
      Nesting.declare(kinds.get(body.id) ?? '', body),
    )
    return [...functions, source]
      .join('\n')
      .replace(
        Nesting.mark,
        (line: string, kind: string, id: string, value: string): string =>
          Nesting.call(kind, id, value),
      )
  }

  /**
   * Function around a nested packet's statements
   * @param kind read or write
   * @param body the nested packet
   */
  private static declare(kind: string, body: NestedBody): string {
    return kind === 'read'
      ? `function rn_${String(body.id)}() {\nlet made\n${body.source}\nreturn made\n}`
      : `function wn_${String(body.id)}(packet) {\n${body.source}\nreturn 0\n}`
  }

  /**
   * Statement calling a nested packet's function
   * @param kind read or write
   * @param id number of the nested packet
   * @param value variable it goes through
   */
  private static call(kind: string, id: string, value: string): string {
    return kind === 'read'
      ? `${value} = rn_${id}()\nif (${value} === null) return null`
      : `if (wn_${id}(${value}) < 0) return -1`
  }

  /**
   * Puts nested packets where they're used
   * @param source statements to fill in
   */
  private inline(source: string): string {
    return source.replace(
      Nesting.mark,
      (line: string, kind: string, id: string, value: string): string => {
        const body = this.inline(this.ordered[Number(id)]?.source ?? '')
        return kind === 'read'
          ? `{\nlet made\n${body}\n${value} = made\n}`
          : `{\nconst packet = ${value}\n${body}\n}`
      },
    )
  }

  /**
   * Characters left after putting everything in place, negative once it's full
   * @param source statements to measure
   * @param left characters still free
   * @param depth packets it's inside
   */
  private room(source: string, left: number, depth: number): number {
    let room = left
    for (const [, , id] of source.matchAll(Nesting.mark)) {
      const inner = this.ordered[Number(id)]?.source ?? ''
      room -= inner.length
      if (room < 0 || depth > this.ordered.length) return -1

      room = this.room(inner, room, depth + 1)
      if (room < 0) return -1
    }

    return room
  }

  /**
   * Number of a nested packet, building it the first time
   * @param owner packet class or variant
   * @param build writes its statements
   */
  private add(owner: unknown, build: NestedBuild): number {
    const known = this.bodies.get(owner)
    if (known !== undefined) return known.id

    const body: NestedBody = { id: this.ordered.length, source: '' }
    this.bodies.set(owner, body)
    this.ordered.push(body)
    body.source = build(body.id).join('\n')
    return body.id
  }
}
