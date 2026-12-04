/* eslint-disable @typescript-eslint/no-extraneous-class */
import { AttributeKey, type Channel } from '@netifyjs/netify'

import type { ConnectionProtocolId } from '../../crypto/protocol/index.ts'
import { InitForm, type InitFormId } from '../../message/init/form/index.ts'
import {
  type InitFields,
  InitRequest,
} from '../../message/init/request/index.ts'
import { PhotonPeer } from '../../message/peer/index.ts'
import type { SubprotocolName } from '../../websocket/subprotocol/index.ts'
import { ValueBytes } from '../value/index.ts'

/**
 * Which server a moved session belongs to
 */
export type SeedRole = 'master' | 'game'

/**
 * What a Photon session knows before it moves to another shard
 */
export type SessionSeed = {
  /**
   * Server the session belongs to
   */
  readonly role: SeedRole

  /**
   * Transport the client connected on
   */
  readonly transport: ConnectionProtocolId

  /**
   * Whether that transport is encrypted
   */
  readonly secure: boolean

  /**
   * Which form of init the client used
   */
  readonly form: InitFormId

  /**
   * Serialisation the client speaks
   */
  readonly protocol: SubprotocolName

  /**
   * Id of the game, or null
   */
  readonly application: string | null

  /**
   * Dotted version of the client library, or null
   */
  readonly clientVersion: string | null

  /**
   * Shifted id of the client SDK, or null
   */
  readonly sdk: number | null

  /**
   * Whether the client reached the server over IPv6
   */
  readonly ipv6: boolean

  /**
   * Address the client connected to, or null
   */
  readonly host: string | null

  /**
   * The token of the init request as protocol 1.8 writes it, or null
   */
  readonly token: Uint8Array | null

  /**
   * Custom init object as protocol 1.8 writes it, or null
   */
  readonly custom: Uint8Array | null

  /**
   * Sealed token a Game Server session logged in with, or null
   */
  readonly ticket: string | null
}

/**
 * Packs and unpacks what a moving session takes along
 * @class
 */
export class Seeds {
  /**
   * Where a session's seed waits for the move
   */
  private static readonly key: AttributeKey<SessionSeed> =
    new AttributeKey<SessionSeed>('photon:cluster:seed')

  /**
   * Leaves a seed on a connection that's about to move
   * @param channel the client's connection
   * @param seed what the session knows
   */
  public static stash(channel: Channel, seed: SessionSeed): void {
    channel.attributes.set<SessionSeed>(Seeds.key, seed)
  }

  /**
   * The seed left on a connection
   * @param channel the client's connection
   */
  public static stashed(channel: Channel): SessionSeed {
    const seed = channel.attributes.get<SessionSeed>(Seeds.key)
    if (seed === null) throw new Error('Seed is missing')

    return seed
  }

  /**
   * What a session takes to its new shard
   * @param role server the session belongs to
   * @param peer what the message layer knows about the connection
   * @param ticket sealed token of a Game Server session, or null
   */
  public static of(
    role: SeedRole,
    peer: PhotonPeer,
    ticket: string | null,
  ): SessionSeed {
    const init = peer.init
    if (init === null) throw new Error('Init is missing')

    return {
      role,
      transport: peer.transport,
      secure: peer.secure,
      form: init.form,
      protocol: init.protocol,
      application: init.application,
      clientVersion: init.clientVersion,
      sdk: init.sdk,
      ipv6: init.ipv6,
      host: init.host,
      token: ValueBytes.write(init.token),
      custom: ValueBytes.write(init.custom),
      ticket,
    }
  }

  /**
   * Starts keeping track of a session moved here
   * @param channel the connection on its new shard
   * @param seed what the session took along
   */
  public static open(channel: Channel, seed: SessionSeed): PhotonPeer {
    const peer = PhotonPeer.open(channel, seed.transport)
    if (seed.secure) peer.vouch()

    return peer
  }

  /**
   * The init request a moved session arrived with
   * @param seed what the session took along
   */
  public static init(seed: SessionSeed): InitRequest {
    const fields: InitFields = {
      protocol: seed.protocol,
      application: seed.application,
      clientVersion: seed.clientVersion,
      sdk: seed.sdk,
      ipv6: seed.ipv6,
      host: seed.host,
      token: ValueBytes.read(seed.token),
      custom: ValueBytes.read(seed.custom),
    }

    switch (seed.form) {
      case InitForm.HTTP:
        return InitRequest.tokened(fields)
      case InitForm.BINARY:
        return InitRequest.binary(fields)
      case InitForm.UPGRADE:
        return InitRequest.addressed(fields)
      default:
        return InitRequest.classic(fields)
    }
  }
}
