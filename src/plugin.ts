import {
  Allowlist,
  ConversationQueue,
  FileCursorStore,
  hostPort,
  runConnectLoop,
  type HostLike,
} from '@astra-lab-group/astra-dsh-messaging-core'
import { QQAdapter } from './qq.js'

export interface ContextLike {
  readonly protocolHost: HostLike
  effect(register: () => () => void): void
  logger?: { error(...args: unknown[]): void }
}

export interface QQPluginConfig {
  readonly appId: string
  readonly clientSecret: string
  readonly allowlist?: readonly string[]
  readonly cursorFile?: string
  readonly intervalMs?: number
  readonly reconnectMs?: number
  /** Overrides for tests and mocks. */
  readonly tokenUrl?: string
  readonly apiBaseUrl?: string
  readonly gatewayUrl?: string
  readonly intents?: number
}

export const inject = ['protocolHost']

export function apply(ctx: ContextLike, config: QQPluginConfig): void {
  const adapter = new QQAdapter({
    appId: config.appId,
    clientSecret: config.clientSecret,
    ...(config.tokenUrl === undefined ? {} : { tokenUrl: config.tokenUrl }),
    ...(config.apiBaseUrl === undefined ? {} : { apiBaseUrl: config.apiBaseUrl }),
    ...(config.gatewayUrl === undefined ? {} : { gatewayUrl: config.gatewayUrl }),
    ...(config.intents === undefined ? {} : { intents: config.intents }),
  })
  const cursor = new FileCursorStore(config.cursorFile ?? '.astra/qq-cursor.json')
  const queue = new ConversationQueue()
  const controller = new AbortController()
  ctx.effect(() => () => {
    controller.abort()
    adapter.close()
  })
  void runConnectLoop(adapter, {
    allowlist: new Allowlist(config.allowlist ?? []),
    cursor,
    queue,
    host: hostPort(ctx.protocolHost),
    ...(config.intervalMs === undefined ? {} : { intervalMs: config.intervalMs }),
    ...(config.reconnectMs === undefined ? {} : { reconnectMs: config.reconnectMs }),
    signal: controller.signal,
    onError: (error) => {
      const logger = ctx.logger
      if (logger !== undefined) logger.error('[qq]', error)
      else console.error('[qq]', error)
    },
  })
}

export default apply
