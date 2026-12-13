import { readFileSync } from 'node:fs'

/** Value of NAME, or content of the file given by NAME_FILE (Docker secret). */
export function setting(name, fallback, env = process.env) {
  const path = env[`${name}_FILE`]
  if (path) return readFileSync(path, 'utf8').trim()
  return env[name] ?? fallback
}

export const config = {
  port: Number(setting('PORT', 3000)),
  metricsPort: Number(setting('METRICS_PORT', 9464)),
  appEnv: setting('APP_ENV', 'local'),
  version: setting('APP_VERSION', 'dev'),
  commit: setting('GIT_SHA', 'unknown'),
  db: {
    host: setting('DB_HOST', 'localhost'),
    port: Number(setting('DB_PORT', 5432)),
    database: setting('DB_NAME', 'lastpair'),
    user: setting('DB_USER', 'lastpair'),
    password: setting('DB_PASSWORD', 'lastpair'),
  },
  redis: {
    host: setting('REDIS_HOST', 'localhost'),
    port: Number(setting('REDIS_PORT', 6379)),
    password: setting('REDIS_PASSWORD', undefined),
  },
  // Pas de valeur par défaut : sans ADMIN_TOKEN, les routes /api/admin refusent tout
  adminToken: setting('ADMIN_TOKEN', undefined) || undefined,
  paymentDelayMs: Number(setting('PAYMENT_DELAY_MS', 200)),
  paymentFailureRate: Number(setting('PAYMENT_FAILURE_RATE', 0)),
  paymentConcurrency: Number(setting('PAYMENT_CONCURRENCY', 5)),
  reservationSeconds: Number(setting('RESERVATION_SECONDS', 300)),
  cookieSecure: setting('COOKIE_SECURE', 'false') === 'true',
  loadTest: setting('LOAD_TEST', 'false') === 'true',
  shutdownDelayMs: Number(setting('SHUTDOWN_DELAY_MS', 2000)),
}
