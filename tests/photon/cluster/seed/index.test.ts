import { afterAll, describe, expect, test } from 'bun:test'

import { Cluster, ShardMap } from '@netifyjs/netify'

import {
  AuthenticateOnceRequest,
  AuthenticateOnceResponse,
  Credentials,
  JoinLobbyRequest,
  JoinLobbyResponse,
  ServerRole,
} from '../../../../src/photon/balancing/index.ts'
import { ClientConnection } from '../../../../src/photon/client/connection/index.ts'
import { ServerEndpoint } from '../../../../src/photon/client/endpoint/index.ts'
import { ConnectionProtocol } from '../../../../src/photon/crypto/protocol/index.ts'
import { EncryptionMode } from '../../../../src/photon/crypto/mode/index.ts'
import { Census } from '../../../fixtures/census/index.ts'
import { Harbour } from '../../../fixtures/harbour/index.ts'

const census = new Census(Harbour.row(60), Harbour.row(2), 2)

const cluster = new Cluster({
  /**
   * A whole Photon deployment per worker
   */
  script: `${import.meta.dir}/../../../fixtures/district/index.ts`,
  /**
   * Two processes with their own ports each
   */
  workers: 2,
  /**
   * A port per shard and a Master that insists on encryption
   */
  env: {
    PORT: String(census.port),
    PROBE: String(census.probe),
    LAYOUT: 'apart',
    SECURE: '1',
  },
}).start()
await cluster.whenReady()

/**
 * The shard the test application's lobbies live on
 */
const capital = new ShardMap({
  /**
   * One slot per worker
   */
  count: 2,
}).shardOf('app')

afterAll(async (): Promise<void> => {
  await cluster.stop()
})

describe('A Photon session moved to another shard', (): void => {
  test('still counts as encrypted for a Master that insists on it', async (): Promise<void> => {
    const options = census.options('udp')
    const name = await ClientConnection.open(
      ServerEndpoint.of('127.0.0.1', census.port),
      ServerRole.NAME,
      options,
      Census.INIT,
    )
    await name.encrypt()
    const granted = await name.ask<AuthenticateOnceResponse>(
      AuthenticateOnceRequest.of(
        ConnectionProtocol.UDP,
        EncryptionMode.DATAGRAM,
        Credentials.of('app', '1.0', 'eu', 'stray', null),
      ),
      AuthenticateOnceResponse,
      true,
    )
    await name.quit()

    const grant = granted.grant
    if (grant === null) throw new Error('Grant is missing')

    const stray = await ClientConnection.open(
      ServerEndpoint.of('127.0.0.1', census.listener(20, 1 - capital)),
      ServerRole.MASTER,
      options,
      { ...Census.INIT, token: grant.token },
      grant.encryptionData,
    )
    const login = await stray.next<AuthenticateOnceResponse>(
      AuthenticateOnceResponse,
    )
    const lobby = await stray.ask<JoinLobbyResponse>(
      JoinLobbyRequest.of(),
      JoinLobbyResponse,
    )
    const reports = await census.reports()
    await stray.quit()

    expect<unknown[]>([
      stray.secure,
      login.returnCode,
      lobby.returnCode,
      reports[capital]?.lobbied,
    ]).toEqual([true, 0, 0, 1])
  }, 20_000)
})
