import type { EncryptionData } from '../data/index.ts'
import { EncryptionMode } from '../mode/index.ts'

/**
 * Where each channel's reliable sequence numbers start on an encrypted connection
 * @class
 */
export class SequenceOffsets {
  /**
   * One byte of the secret per channel, in channel array order
   */
  public readonly values: readonly number[]

  /**
   * Whether the byte is added to a counter or replaces it
   */
  public readonly additive: boolean

  /**
   * @param values one byte of the secret per channel
   * @param additive whether the byte is added to a counter or replaces it
   */
  private constructor(values: readonly number[], additive: boolean) {
    this.values = values
    this.additive = additive
  }

  /**
   * Offsets that are added to the counters, as GCM connections do
   * @param secret the encryption secret
   * @param channels length of the channel array
   */
  public static added(secret: Uint8Array, channels: number): SequenceOffsets {
    return new SequenceOffsets(SequenceOffsets.pick(secret, channels), true)
  }

  /**
   * Offsets that replace the counters, as CBC connections do
   * @param secret the encryption secret
   * @param channels length of the channel array
   */
  public static assigned(
    secret: Uint8Array,
    channels: number,
  ): SequenceOffsets {
    return new SequenceOffsets(SequenceOffsets.pick(secret, channels), false)
  }

  /**
   * Offsets a connection with this encryption data uses, or null
   * @param data mode and secrets from the token
   * @param channels length of the channel array
   */
  public static of(
    data: EncryptionData,
    channels: number,
  ): SequenceOffsets | null {
    if (data.mode === EncryptionMode.DATAGRAM_RANDOM_SEQUENCE) {
      return SequenceOffsets.assigned(data.encryptionSecret, channels)
    }

    if (
      data.mode === EncryptionMode.DATAGRAM_GCM ||
      data.mode === EncryptionMode.DATAGRAM_GCM_RANDOM_SEQUENCE
    ) {
      return SequenceOffsets.added(data.encryptionSecret, channels)
    }

    return null
  }

  /**
   * The secret's bytes, repeated over the channels
   * @param secret the encryption secret
   * @param channels length of the channel array
   */
  private static pick(secret: Uint8Array, channels: number): number[] {
    if (secret.length === 0) throw new Error('Secret is empty')

    return Array.from<unknown, number>(
      { length: channels },
      (_: unknown, index: number): number => secret[index % secret.length] ?? 0,
    )
  }

  /**
   * A counter after the offset of its channel
   * @param index position in the channel array
   * @param current value of the counter so far
   */
  public apply(index: number, current: number): number {
    const offset = this.values[index]
    if (offset === undefined) throw new Error('Channel is out of range')

    return this.additive ? current + offset : offset
  }
}
