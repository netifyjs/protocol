import type { ChannelHandler } from '@netifyjs/netify'

/**
 * Which end of the connection a protocol speaks for
 */
export type Role = 'server' | 'client'

/**
 * Writes packets into bytes someone else made room in
 */
export type DirectWriter = {
  /**
   * Most bytes a packet takes when it's written straight in, or -1
   * @param packet what's being sent
   */
  measure(packet: unknown): number

  /**
   * Writes a measured packet and says how many bytes it took, or -1
   * @param packet what's being sent
   * @param target where it goes
   * @param offset where it starts in the target
   */
  write(packet: unknown, target: Uint8Array, offset: number): number
}

/**
 * A wire protocol, built once and shared by every connection
 * @class
 */
export abstract class Protocol {
  /**
   * Which end this is
   */
  public readonly role: Role

  /**
   * @param role which end this is
   */
  protected constructor(role: Role) {
    this.role = role
  }

  /**
   * A fresh pipeline handler for one connection
   */
  public abstract codec(): ChannelHandler

  /**
   * The bytes a packet takes on the wire, or null for anything else
   * @param packet what's being sent
   */
  public abstract encode(packet: unknown): Uint8Array | null

  /**
   * Writes some packets straight into a socket's outbound bytes, or null
   */
  public straight(): DirectWriter | null {
    return null
  }
}
