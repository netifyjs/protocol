import { WorkerService } from '@netifyjs/netify'

import {
  type PooledAttempt,
  PooledProvider,
} from '../../../src/photon/cluster/pooled/index.ts'

new WorkerService<PooledAttempt, string>((pooled: PooledAttempt): string => {
  const attempt = PooledProvider.attempt(pooled)
  const until = performance.now() + 150
  let rounds = 0
  while (performance.now() < until) rounds += 1

  return JSON.stringify(
    rounds > 0 && attempt.parameters === 'password=right'
      ? { ResultCode: 1, UserId: 'carol' }
      : { ResultCode: 2, Message: 'Wrong password' },
  )
}).listen()
