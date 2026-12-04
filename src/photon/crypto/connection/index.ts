import type { DatagramSeal } from '../../seal/index.ts'
import { EncryptionData } from '../data/index.ts'
import { HmacDatagramSeal } from '../datagram/index.ts'
import { PayloadCipher } from '../payload/index.ts'
import { ConnectionProtocol } from '../protocol/index.ts'
import { Refusal } from '../refusal/index.ts'
import { SequenceOffsets } from '../sequence/index.ts'

/**
 * Encryption a connection gets from the token in its init request
 * @class
 */
export class ConnectionEncryption {
  /**
   * Cipher for flagged messages, or null
   */
  public readonly cipher: PayloadCipher | null

  /**
   * Seal for whole datagrams, or null
   */
  public readonly seal: DatagramSeal | null

  /**
   * Starting sequence numbers per channel, or null
   */
  public readonly offsets: SequenceOffsets | null

  /**
   * Why the connection is turned away, or null
   */
  public readonly refusal: Refusal | null

  /**
   * @param cipher cipher for flagged messages, or null
   * @param seal seal for whole datagrams, or null
   * @param offsets starting sequence numbers per channel, or null
   * @param refusal why the connection is turned away, or null
   */
  private constructor(
    cipher: PayloadCipher | null,
    seal: DatagramSeal | null,
    offsets: SequenceOffsets | null,
    refusal: Refusal | null,
  ) {
    this.cipher = cipher
    this.seal = seal
    this.offsets = offsets
    this.refusal = refusal
  }

  /**
   * Nothing on top of a transport that is already encrypted
   */
  public static plain(): ConnectionEncryption {
    return new ConnectionEncryption(null, null, null, null)
  }

  /**
   * Payload encryption with the token's secret
   * @param cipher cipher for flagged messages
   */
  public static payload(cipher: PayloadCipher): ConnectionEncryption {
    return new ConnectionEncryption(cipher, null, null, null)
  }

  /**
   * Datagram encryption
   * @param seal seal for whole datagrams
   * @param offsets starting sequence numbers per channel, or null
   */
  public static datagram(
    seal: DatagramSeal,
    offsets: SequenceOffsets | null,
  ): ConnectionEncryption {
    return new ConnectionEncryption(null, seal, offsets, null)
  }

  /**
   * No connection at all
   * @param refusal why the connection is turned away
   */
  public static refused(refusal: Refusal): ConnectionEncryption {
    return new ConnectionEncryption(null, null, null, refusal)
  }

  /**
   * What a token's encryption data sets up on a transport
   * @param data mode and secrets from the token, or null
   * @param protocol transport the connection arrived on
   * @param channels length of the connection's channel array
   */
  public static of(
    data: EncryptionData | null,
    protocol: number,
    channels: number,
  ): ConnectionEncryption {
    if (data === null) {
      return ConnectionEncryption.refused(
        Refusal.encryptionData('expected encryption data not provided'),
      )
    }

    if (!EncryptionData.datagrams(data.mode)) {
      return protocol === ConnectionProtocol.WEB_SOCKET_SECURE
        ? ConnectionEncryption.plain()
        : ConnectionEncryption.payload(
            PayloadCipher.issued(data.encryptionSecret),
          )
    }

    if (protocol !== ConnectionProtocol.UDP) {
      return ConnectionEncryption.refused(Refusal.modeMismatch())
    }

    if (!EncryptionData.authenticated(data.mode) || data.authSecret === null) {
      return ConnectionEncryption.refused(
        Refusal.encryptionData(`Unknown Encryption mode ${String(data.mode)}`),
      )
    }

    return ConnectionEncryption.datagram(
      new HmacDatagramSeal(data.encryptionSecret, data.authSecret),
      SequenceOffsets.of(data, channels),
    )
  }
}
