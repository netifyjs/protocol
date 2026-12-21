import { Compiled } from '../../format/compiled/index.ts'
import type { SchemaType } from '../../schema/type/index.ts'

/**
 * Compiles positional constructors for plain Packet.of subclasses
 * @class
 */
export class PacketMaker {
  /**
   * Every base class handed out by Packet.of
   */
  private static readonly bases: Set<unknown> = new Set<unknown>()

  /**
   * Constructors already compiled by packet class
   */
  private static readonly built: Map<unknown, unknown> = new Map<
    unknown,
    unknown
  >()

  /**
   * Static helpers only
   */
  private constructor() {
    return
  }

  /**
   * Registers a generated Packet.of base class
   * @param base generated base constructor
   */
  public static register(base: unknown): void {
    PacketMaker.bases.add(base)
  }

  /**
   * Positional constructor for a plain Packet.of subclass, or null
   * @param type packet class
   */
  public static build<P>(type: SchemaType<P>): unknown {
    const known = PacketMaker.built.get(type)
    if (known !== undefined) return known
    if (!PacketMaker.isPlain<P>(type)) return null

    const maker = PacketMaker.compile<P>(type)
    if (maker !== null) PacketMaker.built.set(type, maker)
    return maker
  }

  /**
   * Source of the constructor, compiled
   * @param type packet class
   */
  private static compile<P>(type: SchemaType<P>): unknown {
    const entries = type.schema.entries
    const args: string[] = []
    const assigns: string[] = []
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]
      if (entry === undefined) continue

      const name = `v${String(index)}`
      args.push(name)
      assigns.push(`this[${Compiled.key(entry.name)}] = ${name}`)
    }

    return Compiled.tryBuild<unknown>(
      ['prototype'],
      [type.prototype],
      [
        `function PacketInstance(${args.join(', ')}) {`,
        ...assigns,
        '}',
        'PacketInstance.prototype = prototype',
        'return PacketInstance',
      ].join('\n'),
    )
  }

  /**
   * Whether a packet class has no custom constructor, fields or from override
   * @param type packet class
   */
  private static isPlain<P>(type: SchemaType<P>): boolean {
    const candidate: unknown = type
    if (typeof candidate !== 'function') return false
    if (PacketMaker.bases.has(candidate)) return true

    const base: unknown = Object.getPrototypeOf(candidate)
    if (!PacketMaker.bases.has(base)) return false
    if (type.from !== (base as SchemaType<unknown>).from) return false

    return PacketMaker.hasEmptyBody(Function.prototype.toString.call(candidate))
  }

  /**
   * Whether a class source string has an empty class body
   * @param source stringified class definition
   */
  private static hasEmptyBody(source: string): boolean {
    if (!source.startsWith('class') || !source.endsWith('}')) return false

    let parens = 0
    let brackets = 0
    let braces = 0
    let bodyStart = -1

    for (let index = 5; index < source.length; index++) {
      const code = source.charCodeAt(index)
      if (code === 0x27 || code === 0x22 || code === 0x60) {
        index += 1
        while (index < source.length) {
          const inner = source.charCodeAt(index)
          if (inner === 0x5c) {
            index += 2
            continue
          }

          if (inner === code) break
          if (
            code === 0x60 &&
            inner === 0x24 &&
            source.charCodeAt(index + 1) === 0x7b
          ) {
            return false
          }

          index += 1
        }

        continue
      }

      if (code === 0x2f) {
        const next = source.charCodeAt(index + 1)
        if (next === 0x2f) {
          index += 2
          while (index < source.length && source.charCodeAt(index) !== 0x0a) {
            index += 1
          }

          continue
        }

        if (next === 0x2a) {
          const close = source.indexOf('*/', index + 2)
          if (close < 0) return false
          index = close + 1
          continue
        }
      }

      if (code === 0x28) parens += 1
      else if (code === 0x29) parens -= 1
      else if (code === 0x5b) brackets += 1
      else if (code === 0x5d) brackets -= 1
      else if (code === 0x7b) {
        if (parens === 0 && brackets === 0 && braces === 0) {
          bodyStart = index
          break
        }

        braces += 1
      } else if (code === 0x7d) {
        braces -= 1
      }
    }

    if (bodyStart < 0) return false

    for (let index = bodyStart + 1; index < source.length - 1; index++) {
      const code = source.charCodeAt(index)
      if (code !== 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
        return false
      }
    }

    return true
  }
}
