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
   * Custom shard URL resolver, or null
   */
  private readonly resolver: ((host: string, port: number) => string) | null

  /**
   * Whether default shard handoff may switch hosts
   */
  private readonly allowCrossHost: boolean

  /**
   * Whether shard handoff may downgrade wss to ws
   */
  private readonly allowDowngrade: boolean

  /**
   * @param resolver custom shard URL resolver, or null
   * @param allowCrossHost whether default handoff may switch hosts
   * @param allowDowngrade whether handoff may downgrade wss to ws
   */
  public constructor(
    resolver: ((host: string, port: number) => string) | null,
    allowCrossHost: boolean,
    allowDowngrade: boolean,
  ) {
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
   * Computes and validates the next shard WebSocket URL
   * @param currentUrl active WebSocket URL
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
    return ShardTarget.validateUrl(currentUrl, rawUrl, this.allowDowngrade)
  }

  /**
   * Builds a shard WebSocket URL while preserving the active scheme and path
   * @param currentUrl current WebSocket URL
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
    const defaultPort = current.protocol === 'wss:' ? 443 : 80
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
        probe.pathname !== '/' ||
        probe.search.length > 0 ||
        probe.hash.length > 0 ||
        probe.hostname.length === 0 ||
        probe.port !== expectedPort
      ) {
        throw new Error('Shard host is invalid')
      }

      if (!allowCrossHost && probe.hostname !== current.hostname) {
        throw new Error('Shard host is refused')
      }

      next.hostname = probe.hostname
      if (next.hostname !== probe.hostname) {
        throw new Error('Shard host is invalid')
      }
    }

    next.port = String(port)
    return next.toString()
  }

  /**
   * Checks a resolved shard URL scheme, credentials and TLS downgrade rules
   * @param currentUrl active WebSocket URL
   * @param nextUrl resolved target URL
   * @param allowDowngrade whether wss to ws downgrade is permitted
   */
  private static validateUrl(
    currentUrl: string,
    nextUrl: string,
    allowDowngrade: boolean,
  ): string {
    let parsed: URL
    try {
      parsed = new URL(nextUrl)
    } catch (cause) {
      throw new Error('Shard URL is invalid', { cause })
    }

    if (
      (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') ||
      parsed.username.length > 0 ||
      parsed.password.length > 0 ||
      parsed.hash.length > 0
    ) {
      throw new Error('Shard URL is invalid')
    }

    const current = new URL(currentUrl)
    if (
      !allowDowngrade &&
      current.protocol === 'wss:' &&
      parsed.protocol === 'ws:'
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
