import { DecoderError } from '@netifyjs/netify/errors'
import type { ByteReader } from '../../format/bytes/reader/index.ts'
import { SyncOperation } from '../operation/index.ts'

/**
 * Reads which entity each record in a frame is about
 * @class
 */
export class HeadReader {
  /**
   * The entity's number
   */
  public id: number

  /**
   * Bit for each changed field, for updates
   */
  public mask: number

  /**
   * What happened to it
   */
  public operation: SyncOperation

  /**
   * Starts on an empty frame
   */
  public constructor() {
    this.id = 0
    this.mask = 0
    this.operation = SyncOperation.update
  }

  /**
   * Starts on another frame
   */
  public start(): void {
    this.id = 0
    this.mask = 0
  }

  /**
   * Reads the next one
   * @param reader where it comes from
   */
  public read(reader: ByteReader): void {
    const head = reader.varUint()
    if (head % 2 === 0) {
      this.operation = SyncOperation.update
      this.step(head / 2)
      return
    }

    if (head % 4 === 1) {
      this.operation = SyncOperation.update
      this.step((head - 1) / 4)
      this.mask = reader.varUint()
      return
    }

    this.readRare(head, reader)
  }

  /**
   * Reads anything but an update
   * @param head its first number
   * @param reader where the rest comes from
   */
  private readRare(head: number, reader: ByteReader): void {
    if (head % 8 === 3) {
      this.operation = SyncOperation.enter
      this.step((head - 3) / 8)
    } else if (head % 16 === 7) {
      this.operation = SyncOperation.hide
      this.step((head - 7) / 16)
    } else if (head % 32 === 15) {
      this.operation = SyncOperation.remove
      this.step((head - 15) / 32)
    } else {
      if (head !== 31 || this.id === 0) {
        throw new DecoderError('Entity record is invalid')
      }

      this.id = 0
      this.read(reader)
    }
  }

  /**
   * Moves on to a later entity
   * @param gap how far
   */
  private step(gap: number): void {
    this.id += gap
    if (gap === 0 || this.id > Number.MAX_SAFE_INTEGER) {
      throw new DecoderError('Entity record is invalid')
    }
  }
}
