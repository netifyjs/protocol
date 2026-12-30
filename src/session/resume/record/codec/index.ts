import { createHash } from 'node:crypto'

import { DecoderError } from '@netifyjs/netify'

import { BrowserBinaryReader } from '../../../../browser/binary/codec/reader/index.ts'
import { BrowserBinaryShape } from '../../../../browser/binary/codec/shape/index.ts'
import { BrowserBinaryWriter } from '../../../../browser/binary/codec/writer/index.ts'
import { SessionRecord } from '../session/index.ts'

/**
 * Turns sessions into bytes and back
 * @class
 */
export class RecordCodec {
  /**
   * Layout of a record
   */
  private static readonly layout: number = 2

  /**
   * Most bytes in one session
   */
  private static readonly most: number = 1024 * 1024 * 1024

  /**
   * Knows the fields
   */
  private readonly shape: BrowserBinaryShape<SessionRecord>

  /**
   * Buffer each session is packed in
   */
  private readonly writer: BrowserBinaryWriter

  /**
   * Compiles the fields once
   */
  public constructor() {
    this.shape = BrowserBinaryShape.of<SessionRecord>(SessionRecord)
    this.writer = new BrowserBinaryWriter(RecordCodec.most, 'big')
  }

  /**
   * Name to store a session under, which gives nothing away
   * @param token the client's token
   */
  public static keyOf(token: string): string {
    return createHash('sha256').update(token).digest('base64url')
  }

  /**
   * Packs a session
   * @param record the session
   */
  public encode(record: SessionRecord): Uint8Array {
    const { writer } = this
    writer.start(0)
    writer.uint8(RecordCodec.layout)
    this.shape.write(record, writer)
    return writer.copy()
  }

  /**
   * Unpacks a session, or null for one from another release
   * @param bytes the packed session
   */
  public decode(bytes: Uint8Array): SessionRecord | null {
    const reader = new BrowserBinaryReader('big')
    reader.begin(bytes, 0, bytes.length)
    if (reader.uint8() !== RecordCodec.layout) return null

    const record = this.shape.read(reader)
    if (reader.remaining > 0) throw new DecoderError('Session is too long')

    return record
  }
}
