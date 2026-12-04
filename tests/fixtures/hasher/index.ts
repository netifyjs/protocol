import { WorkerService } from '@netifyjs/netify'

new WorkerService<string, string>((secret: string): string => {
  const until = performance.now() + 150
  let rounds = 0
  while (performance.now() < until) rounds += 1

  return rounds > 0 ? secret : ''
}).listen()
