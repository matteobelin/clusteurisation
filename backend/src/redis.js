import { createClient } from 'redis'
import { config } from './config.js'
import { log } from './log.js'

export const QUEUE = 'orders:pending'
export const CHANNEL = 'drops:changed'
export const CACHE = 'cache:drops'

export function newRedis() {
  const { host, port, password } = config.redis
  const client = createClient({ socket: { host, port, connectTimeout: 3000 }, password, disableOfflineQueue: true })
  client.on('error', (err) => log.warn({ err: err.message }, 'redis error'))
  return client
}
