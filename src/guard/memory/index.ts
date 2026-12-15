import { Clock } from '../clock/index.ts'
import type { LimitStore } from '../limit/index.ts'

/**
 * Rate limit counts kept in this process
 * @class
 */
export class MemoryLimitStore implements LimitStore {
  /**
   * How often spent keys get cleared out, in ms
   */
  private static readonly sweepEvery: number = 10_000

  /**
   * Most keys kept in memory by default
   */
  public static readonly defaultMaxEntries: number = 100_000

  /**
   * When each key frees up again, in ms
   */
  private readonly due: Map<string, number>

  /**
   * Keys that have reached their limit and must stay pinned
   */
  private readonly blocked: Set<string>

  /**
   * Keys below their limit in insertion order
   */
  private readonly quiet: Set<string>

  /**
   * Most keys kept in memory at once
   */
  private readonly maxEntries: number

  /**
   * When keys were last cleared out
   */
  private swept: number

  /**
   * Starts with nothing counted
   * @param maxEntries most keys kept in memory at once
   */
  public constructor(maxEntries: number = MemoryLimitStore.defaultMaxEntries) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error('Limit store size is invalid')
    }

    this.due = new Map<string, number>()
    this.blocked = new Set<string>()
    this.quiet = new Set<string>()
    this.maxEntries = maxEntries
    this.swept = 0
  }

  /**
   * Minimum gap between full sweeps triggered at capacity, in ms
   */
  private static readonly fullSweepGap: number = 1_000

  /**
   * Oldest entries checked per full insert
   */
  private static readonly probeLimit: number = 8

  /**
   * Maximum normalised IPv6 source keys cached in memory
   */
  private static readonly ipv6CacheLimit: number = 4096

  /**
   * Maximum raw address length eligible for source key caching
   */
  private static readonly maxCachedAddressLength: number = 128

  /**
   * Bounded cache of normalised IPv6 source keys
   */
  private static readonly ipv6Cache: Map<string, string> = new Map<
    string,
    string
  >()

  /**
   * Normalises an address into an IPv4 host or canonical IPv6 /64 prefix
   * @param address remote IP address
   */
  public static sourceKey(address: string): string {
    if (MemoryLimitStore.isCleanIpv4(address)) return address

    const cached = MemoryLimitStore.ipv6Cache.get(address)
    if (cached !== undefined) return cached

    const normalized = MemoryLimitStore.normaliseSource(address)
    if (address.length <= MemoryLimitStore.maxCachedAddressLength) {
      if (MemoryLimitStore.ipv6Cache.size >= MemoryLimitStore.ipv6CacheLimit) {
        MemoryLimitStore.ipv6Cache.clear()
      }

      MemoryLimitStore.ipv6Cache.set(address, normalized)
    }

    return normalized
  }

  /**
   * Whether an address consists solely of ASCII digits and dots
   * @param address remote IP address
   */
  private static isCleanIpv4(address: string): boolean {
    const length = address.length
    if (length === 0) return false

    for (let index = 0; index < length; index++) {
      const code = address.charCodeAt(index)
      if ((code < 48 || code > 57) && code !== 46) return false
    }

    return true
  }

  /**
   * Strips brackets, zone ids and casing then canonicalises IPv6 prefixes
   * @param address remote IP address
   */
  private static normaliseSource(address: string): string {
    let plain = address.trim()
    if (plain.startsWith('[') && plain.endsWith(']')) {
      plain = plain.slice(1, -1)
    }

    const zone = plain.indexOf('%')
    if (zone >= 0) plain = plain.slice(0, zone)

    plain = plain.toLowerCase()
    if (!plain.includes(':')) return plain

    const hextets = MemoryLimitStore.hextetsOf(plain)
    if (hextets === null) return plain

    if (
      hextets[0] === 0 &&
      hextets[1] === 0 &&
      hextets[2] === 0 &&
      hextets[3] === 0 &&
      hextets[4] === 0 &&
      hextets[5] === 0xffff
    ) {
      const high = hextets[6] ?? 0
      const low = hextets[7] ?? 0
      return `${String(high >>> 8)}.${String(high & 0xff)}.${String(low >>> 8)}.${String(low & 0xff)}`
    }

    return `${(hextets[0] ?? 0).toString(16)}:${(hextets[1] ?? 0).toString(16)}:${(hextets[2] ?? 0).toString(16)}:${(hextets[3] ?? 0).toString(16)}::/64`
  }

  /**
   * Parses an IPv6 address into eight 16-bit hextets, or null
   * @param address lowercase IPv6 text without zone id
   */
  private static hextetsOf(address: string): number[] | null {
    const split = address.indexOf('::')
    if (split >= 0 && address.includes('::', split + 2)) return null

    const leftText = split >= 0 ? address.slice(0, split) : address
    const rightText = split >= 0 ? address.slice(split + 2) : ''
    const left = MemoryLimitStore.parseGroups(leftText, split < 0)
    if (left === null) return null

    const right =
      split >= 0 ? MemoryLimitStore.parseGroups(rightText, true) : []
    if (right === null) return null

    if (split < 0) return left.length === 8 ? left : null
    if (left.length + right.length >= 8) return null

    const gap = 8 - left.length - right.length
    const out = new Array<number>(8).fill(0)
    for (let index = 0; index < left.length; index++) {
      out[index] = left[index] ?? 0
    }

    const tail = left.length + gap
    for (let index = 0; index < right.length; index++) {
      out[tail + index] = right[index] ?? 0
    }

    return out
  }

  /**
   * Parses colon-separated IPv6 groups with optional trailing IPv4, or null
   * @param text group slice
   * @param allowIpv4 whether an embedded IPv4 tail is allowed
   */
  private static parseGroups(
    text: string,
    allowIpv4: boolean,
  ): number[] | null {
    if (text.length === 0) return []

    const parts = text.split(':')
    const out: number[] = []
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index] ?? ''
      if (part.length === 0) return null

      if (part.includes('.')) {
        if (!allowIpv4 || index !== parts.length - 1) return null

        const octets = part.split('.')
        if (octets.length !== 4) return null

        const bytes: number[] = []
        for (const octet of octets) {
          if (
            octet.length === 0 ||
            octet.length > 3 ||
            (octet.length > 1 && octet.startsWith('0'))
          ) {
            return null
          }

          let value = 0
          for (let at = 0; at < octet.length; at++) {
            const digit = octet.charCodeAt(at) - 48
            if (digit < 0 || digit > 9) return null
            value = value * 10 + digit
          }

          if (value > 255) return null
          bytes.push(value)
        }

        out.push(
          ((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0),
          ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0),
        )
        continue
      }

      if (part.length > 4) return null

      let value = 0
      for (let at = 0; at < part.length; at++) {
        const code = part.charCodeAt(at)
        const digit =
          code >= 48 && code <= 57
            ? code - 48
            : code >= 97 && code <= 102
              ? code - 87
              : -1
        if (digit < 0) return null
        value = (value << 4) | digit
      }

      out.push(value)
    }

    return out
  }

  /**
   * Counts a packet against a key, true if it's within the limit
   * @param key who or what is counted
   * @param count most units in a window
   * @param window how long a window lasts, in ms
   * @param cost units consumed by this packet, 1 by default
   */
  public take(key: string, count: number, window: number, cost = 1): boolean {
    if (
      !Number.isFinite(count) ||
      count <= 0 ||
      !Number.isFinite(window) ||
      window <= 0 ||
      !Number.isFinite(cost) ||
      cost <= 0 ||
      cost > count
    ) {
      return false
    }

    const now = Clock.now()
    if (now - this.swept >= MemoryLimitStore.sweepEvery) this.sweep(now)

    const interval = window / count
    const emission = interval * cost
    const ceiling = window - emission + Clock.slack
    const existing = this.due.get(key)
    const due = existing ?? now
    const start = due > now ? due : now
    if (start - now > ceiling) {
      if (existing !== undefined) {
        if (this.due.size >= this.maxEntries >>> 1) {
          this.due.delete(key)
          this.due.set(key, existing)
        }

        if (!this.blocked.has(key)) {
          this.blocked.add(key)
          this.quiet.delete(key)
        }
      }

      return false
    }

    const next = start + emission
    const saturated = next - now > window - interval + Clock.slack
    if (existing !== undefined) {
      const pressured = this.due.size >= this.maxEntries >>> 1
      if (pressured) this.due.delete(key)

      this.due.set(key, next)
      if (saturated) {
        if (!this.blocked.has(key)) {
          this.blocked.add(key)
          this.quiet.delete(key)
        }
      } else {
        const wasBlocked = this.blocked.size > 0 && this.blocked.delete(key)
        if (wasBlocked) {
          this.quiet.add(key)
        } else if (pressured) {
          this.quiet.delete(key)
          this.quiet.add(key)
        }
      }

      return true
    }

    if (this.due.size >= this.maxEntries) {
      if (now - this.swept >= MemoryLimitStore.fullSweepGap) {
        this.sweep(now)
      } else {
        this.reapOldest(now)
      }

      if (this.due.size >= this.maxEntries) this.evictQuiet()
      if (this.due.size >= this.maxEntries) return false
    }

    this.due.set(key, next)
    if (saturated) this.blocked.add(key)
    else this.quiet.add(key)
    return true
  }

  /**
   * Drops the oldest non-blocked key to prevent spoofed-IP lockouts
   */
  private evictQuiet(): void {
    const oldest = this.quiet.values().next().value
    if (oldest === undefined) return

    this.quiet.delete(oldest)
    this.due.delete(oldest)
  }

  /**
   * Drops expired entries from the front of the map without a full scan
   * @param now the time, in ms
   */
  private reapOldest(now: number): void {
    let checked = 0
    for (const [key, due] of this.due) {
      if (due <= now) {
        this.due.delete(key)
        this.blocked.delete(key)
        this.quiet.delete(key)
      }

      checked += 1
      if (checked >= MemoryLimitStore.probeLimit) return
    }
  }

  /**
   * Drops every key that's free again
   * @param now the time, in ms
   */
  private sweep(now: number): void {
    this.swept = now

    for (const [key, due] of this.due) {
      if (due <= now) {
        this.due.delete(key)
        this.blocked.delete(key)
        this.quiet.delete(key)
      }
    }
  }
}
