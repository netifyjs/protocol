import type { Transport } from '@netifyjs/netify'

/**
 * A socket that keeps every byte written to it
 * @class
 */
export class Wire implements Transport {
  /**
   * Made up peer address
   */
  public readonly remoteAddress: string

  /**
   * Made up peer port
   */
  public readonly remotePort: number

  /**
   * Each write in the order it came
   */
  public readonly writes: Uint8Array[]

  /**
   * Whether the channel hung up
   */
  public ended: boolean

  /**
   * Starts open with nothing written
   */
  public constructor() {
    this.remoteAddress = '127.0.0.1'
    this.remotePort = 1
    this.writes = []
    this.ended = false
  }

  /**
   * Every byte written so far, joined up
   */
  public get bytes(): Uint8Array {
    const joined = new Uint8Array(
      this.writes.reduce<number>(
        (total: number, part: Uint8Array): number => total + part.length,
        0,
      ),
    )
    let at = 0

    for (const part of this.writes) {
      joined.set(part, at)
      at += part.length
    }

    return joined
  }

  /**
   * Keeps a copy of all of it
   * @param bytes what the channel sent
   */
  public write(bytes: Uint8Array): number {
    this.writes.push(bytes.slice())
    return bytes.length
  }

  /**
   * Keeps a copy of part of an array
   * @param bytes the array
   * @param offset where the part starts
   * @param length how long it is
   */
  public writeRange(bytes: Uint8Array, offset: number, length: number): number {
    this.writes.push(bytes.slice(offset, offset + length))
    return length
  }

  /**
   * Notes the hang up
   */
  public end(): void {
    this.ended = true
  }

  /**
   * Always pauses
   */
  public pause(): boolean {
    return true
  }

  /**
   * Nothing to resume
   */
  public resume(): void {
    return undefined
  }
}
