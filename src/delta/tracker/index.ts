import type { SchemaType } from '../../schema/index.ts'
import { DeltaCodec } from '../codec/index.ts'

/**
 * Tracks a state object across ticks and emits snapshots or sparse delta patches
 * @class
 */
export class DeltaTracker<P extends object> {
  /**
   * Underlying delta codec for the tracked schema
   */
  private readonly codec: DeltaCodec<P>

  /**
   * Last flushed state baseline
   */
  private baseline: P

  /**
   * Latest local state awaiting flush
   */
  private state: P

  /**
   * @param codec compiled delta codec for the schema
   * @param initial starting state
   */
  private constructor(codec: DeltaCodec<P>, initial: P) {
    this.codec = codec
    this.baseline = initial
    this.state = initial
  }

  /**
   * Creates a delta tracker seeded with an initial state
   * @param type packet class carrying the schema
   * @param initial starting state
   */
  public static of<P extends object>(
    type: SchemaType<P>,
    initial: P,
  ): DeltaTracker<P> {
    return new DeltaTracker<P>(DeltaCodec.of<P>(type), initial)
  }

  /**
   * Current state held by the tracker
   */
  public get current(): P {
    return this.state
  }

  /**
   * Replaces the current state without advancing the flushed baseline
   * @param next updated packet state
   */
  public update(next: P): void {
    this.state = next
  }

  /**
   * Applies partial field updates onto the current state
   * @param changes fields to overwrite
   */
  public patch(changes: Partial<P>): void {
    this.state = this.codec.merge(this.state, changes)
  }

  /**
   * Encodes a full snapshot of the current state
   */
  public snapshot(): Uint8Array {
    return this.codec.encodeFull(this.state)
  }

  /**
   * Encodes a delta patch since the last flush and advances the baseline, or null
   */
  public flush(): Uint8Array | null {
    const diff = this.codec.encodeDiff(this.baseline, this.state)
    if (diff !== null) this.baseline = this.state

    return diff
  }
}
