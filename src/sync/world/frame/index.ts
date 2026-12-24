import { SyncOperation } from '../../operation/index.ts'
import { FrameStamp } from '../../stamp/index.ts'
import { SyncArena } from '../arena/index.ts'

/**
 * Changes for one player, with each entity as a step from the one before
 * @class
 */
export class SyncFrame extends SyncArena {
  /**
   * Most bytes a record takes besides its fields
   */
  public static readonly overhead: number = 16

  /**
   * Record that takes ids back to the start
   */
  private static readonly restart: number = 31

  /**
   * Id of the record before
   */
  private last: number

  /**
   * Changed fields of the update before
   */
  private mask: number

  /**
   * Starts empty
   */
  public constructor() {
    super()
    this.last = 0
    this.mask = 0
  }

  /**
   * Starts another frame
   */
  public open(): void {
    this.start(0)
    this.room(FrameStamp.most)
    this.last = 0
    this.mask = 0
  }

  /**
   * Bytes of changes so far
   */
  public get filled(): number {
    return this.length - FrameStamp.most
  }

  /**
   * Puts a stamp in front and copies it all out
   * @param stamp when the changes are from
   * @param base stamp the client can measure it from, or null
   */
  public seal(stamp: FrameStamp, base: FrameStamp | null): Uint8Array {
    const end = this.length
    stamp.write(this, base)

    const start = FrameStamp.most - (this.length - end)
    this.buffer.copyWithin(start, end, this.length)
    return this.buffer.slice(start, end)
  }

  /**
   * Adds the fields that changed on an entity
   * @param id the entity's number
   * @param mask bit for each changed field
   * @param source where the fields are packed, behind a spare byte
   * @param at the spare byte
   * @param size how long they are with it
   */
  public update(
    id: number,
    mask: number,
    source: SyncArena,
    at: number,
    size: number,
  ): void {
    const gap = id - this.last
    if (mask !== this.mask || gap <= 0 || gap > 63) {
      this.updateFar(id, mask)
      this.append(source, at + 1, size - 1)
      return
    }

    this.last = id
    this.appendAs(gap * 2, source, at, size)
  }

  /**
   * Adds an entity with every field
   * @param id the entity's number
   * @param source where its class and fields are packed
   * @param at their first byte
   * @param size how long they are
   */
  public enter(id: number, source: SyncArena, at: number, size: number): void {
    this.varUint(this.step(id) * 8 + 3)
    this.append(source, at, size)
  }

  /**
   * Adds an entity to forget
   * @param id the entity's number
   * @param operation why it went
   */
  public leave(id: number, operation: SyncOperation): void {
    const gap = this.step(id)
    this.varUint(
      operation === SyncOperation.hide ? gap * 16 + 7 : gap * 32 + 15,
    )
  }

  /**
   * Starts an update that takes more than one byte
   * @param id the entity's number
   * @param mask bit for each changed field
   */
  private updateFar(id: number, mask: number): void {
    const gap = this.step(id)
    if (mask === this.mask) {
      this.varUint(gap * 2)
      return
    }

    this.mask = mask
    this.varUint(gap * 4 + 1)
    this.varUint(mask)
  }

  /**
   * Steps to an entity and says how far that was
   * @param id the entity's number
   */
  private step(id: number): number {
    if (id <= this.last) {
      this.varUint(SyncFrame.restart)
      this.last = 0
    }

    const gap = id - this.last
    this.last = id
    return gap
  }
}
