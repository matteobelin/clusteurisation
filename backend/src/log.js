import pino from 'pino'
import { config } from './config.js'

export const log = pino({ level: process.env.LOG_LEVEL ?? 'info', base: { env: config.appEnv, version: config.version } })
