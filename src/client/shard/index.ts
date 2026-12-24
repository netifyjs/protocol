/**
 * Resolves and checks shard handoff target URLs
 * @class
 */
export class ShardTarget {
  /**
   * Characters disallowed in raw Move hostnames
   */
  private static readonly forbiddenHost: RegExp = /[\s/?#@\\]/

  /**
   * Ports a URL leaves out, by scheme
   */
  private static readonly defaultPorts: ReadonlyMap<string, number> = new Map<
    string,
    number
  >([
    ['ws:', 80],
    ['wss:', 443],
  ])

  /**
   * Schemes a move may lead to
   */
  private readonly schemes: readonly string[]

  /**
   * Schemes that encrypt
   */
  private readonly secure: ReadonlySet<string>

  /**
   * Custom shard URL resolver, or null
   */
  private readonly resolver: ((host: string, port: number) => string) | null

  /**
   * Whether default shard handoff may switch hosts
   */
  private readonly allowCrossHost: boolean

  /**
   * Whether shard handoff may drop encryption
   */
  private readonly allowDowngrade: boolean

  /**
   * @param schemes schemes a move may lead to
   * @param secure schemes that encrypt
   * @param resolver custom shard URL resolver, or null
   * @param allowCrossHost whether default handoff may switch hosts
   * @param allowDowngrade whether handoff may drop encryption
   */
  public constructor(
    schemes: readonly string[],
    secure: ReadonlySet<string>,
    resolver: ((host: string, port: number) => string) | null,
    allowCrossHost: boolean,
    allowDowngrade: boolean,
  ) {
    this.schemes = schemes
    this.secure = secure
    this.resolver = resolver
    this.allowCrossHost = allowCrossHost
    this.allowDowngrade = allowDowngrade
  }

  /**
   * Whether a custom shard resolver is configured
   */
  public get custom(): boolean {
    return this.resolver !== null
  }

  /**
   * Works out where a move leads
   * @param currentUrl address in use now
   * @param host host from Move
   * @param port port from Move
   */
  public resolve(currentUrl: string, host: string, port: number): string {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Shard port is invalid')
    }

    if (
      host.length > 0 &&
      (ShardTarget.forbiddenHost.test(host) || ShardTarget.hasControl(host))
    ) {
      throw new Error('Shard host is invalid')
    }

    const rawUrl =
      this.resolver !== null
        ? this.resolver(host, port)
        : ShardTarget.defaultUrl(currentUrl, host, port, this.allowCrossHost)
    return this.validateUrl(currentUrl, rawUrl)
  }

  /**
   * Swaps host and port in the current address
   * @param currentUrl address in use now
   * @param host host from Move, or empty to reuse current host
   * @param port port from Move
   * @param allowCrossHost whether switching to another host is permitted
   */
  private static defaultUrl(
    currentUrl: string,
    host: string,
    port: number,
    allowCrossHost: boolean,
  ): string {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Shard port is invalid')
    }

    const current = new URL(currentUrl)
    const next = new URL(currentUrl)
    const defaultPort = ShardTarget.defaultPorts.get(current.protocol)
    const expectedPort = port === defaultPort ? '' : String(port)

    if (host.length > 0) {
      if (ShardTarget.forbiddenHost.test(host)) {
        throw new Error('Shard host is invalid')
      }

      const candidate =
        host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
      let probe: URL
      try {
        probe = new URL(`${current.protocol}//${candidate}:${String(port)}`)
      } catch (cause) {
        throw new Error('Shard host is invalid', { cause })
      }

      if (
        probe.username.length > 0 ||
        probe.password.length > 0 ||
        (probe.pathname !== '/' && probe.pathname !== '') ||
        probe.search.length > 0 ||
        probe.hash.length > 0 ||
        probe.hostname.length === 0 ||
        probe.port !== expectedPort
      ) {
        throw new Error('Shard host is invalid')
      }

      if (
        !allowCrossHost &&
        probe.hostname.toLowerCase() !== current.hostname.toLowerCase()
      ) {
        throw new Error('Shard host is refused')
      }

      next.hostname = probe.hostname
      if (next.hostname !== probe.hostname) {
        throw new Error('Shard host is invalid')
      }

      if (next.hostname !== current.hostname) {
        next.username = ''
        next.password = ''
      }
    }

    next.port = String(port)
    next.hash = ''
    return next.toString()
  }

  /**
   * Checks a resolved shard URL scheme, credentials and TLS downgrade rules
   * @param currentUrl address in use now
   * @param nextUrl resolved target URL
   */
  private validateUrl(currentUrl: string, nextUrl: string): string {
    let parsed: URL
    try {
      parsed = new URL(nextUrl)
    } catch (cause) {
      throw new Error('Shard URL is invalid', { cause })
    }

    const current = new URL(currentUrl)
    const isSafe =
      parsed.username.length + parsed.password.length === 0 ||
      (parsed.hostname === current.hostname &&
        parsed.username === current.username &&
        parsed.password === current.password)
    if (
      !this.schemes.includes(parsed.protocol) ||
      parsed.hostname.length === 0 ||
      !isSafe ||
      parsed.hash.length > 0
    ) {
      throw new Error('Shard URL is invalid')
    }

    if (
      !this.allowDowngrade &&
      this.secure.has(current.protocol) &&
      !this.secure.has(parsed.protocol)
    ) {
      throw new Error('Shard URL downgrade is refused')
    }

    return parsed.toString()
  }

  /**
   * Whether text holds ASCII control characters
   * @param value candidate host text
   */
  private static hasControl(value: string): boolean {
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index)
      if (code <= 0x1f || code === 0x7f) return true
    }

    return false
  }
}
