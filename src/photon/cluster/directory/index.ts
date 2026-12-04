import type { ServerAddress } from '../../registry/index.ts'

/**
 * Addresses of one server by transport id
 */
export type AddressTable = Readonly<Record<number, ServerAddress>>

/**
 * Where clients reach the servers of one shard
 */
export type ShardAddresses = {
  /**
   * The Master's addresses, or null
   */
  readonly master: AddressTable | null

  /**
   * The Game Server's addresses, or null
   */
  readonly game: AddressTable | null
}

/**
 * Knows where clients reach each shard's servers
 * @class
 */
export class Directory {
  /**
   * The forms an address comes in
   */
  private static readonly FORMS: readonly (keyof ServerAddress)[] = [
    'ipv4',
    'ipv6',
    'hostname',
  ]

  /**
   * Addresses by shard
   */
  private readonly entries: Map<number, ShardAddresses>

  /**
   * Starts knowing nobody
   */
  public constructor() {
    this.entries = new Map<number, ShardAddresses>()
  }

  /**
   * Notes where a shard's servers are, true if that's news
   * @param shard which shard
   * @param addresses where clients reach it
   */
  public note(shard: number, addresses: ShardAddresses): boolean {
    const known = this.entries.has(shard)
    this.entries.set(shard, addresses)

    return !known
  }

  /**
   * Forgets a shard
   * @param shard which shard
   */
  public forget(shard: number): void {
    this.entries.delete(shard)
  }

  /**
   * What's known about a shard, or null
   * @param shard which shard
   */
  public of(shard: number): ShardAddresses | null {
    return this.entries.get(shard) ?? null
  }

  /**
   * The same address on another shard, or the address as it is
   * @param role which server the address belongs to
   * @param transport transport id of the client
   * @param address what a server on some shard advertises
   * @param shard where the client should go
   */
  public translate(
    role: keyof ShardAddresses,
    transport: number,
    address: string,
    shard: number,
  ): string {
    const target = this.entries.get(shard)?.[role]?.[transport]
    if (target === undefined) return address

    for (const entry of this.entries.values()) {
      const forms = entry[role]?.[transport]
      const form = Directory.FORMS.find(
        (name: keyof ServerAddress): boolean => forms?.[name] === address,
      )
      if (form !== undefined) return target[form] ?? address
    }

    return address
  }
}
