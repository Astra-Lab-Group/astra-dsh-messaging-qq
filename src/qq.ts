/**
 * The QQ adapter, official bot platform.
 *
 * Auth is an app-level access token; events arrive over the platform's
 * WebSocket gateway; replies are one REST call per openid. No session state
 * lives here.
 */

import type { InboundMessage, PlatformAdapter } from '@astra-lab-group/astra-dsh-messaging-core'

export interface QQOptions {
  /** App id from the QQ bot console. */
  readonly appId: string
  /** App secret. Never logged. */
  readonly clientSecret: string
  /** Token endpoint override for tests. */
  readonly tokenUrl?: string
  /** API base override for tests. */
  readonly apiBaseUrl?: string
  /** Gateway URL override for tests; otherwise discovered from the API. */
  readonly gatewayUrl?: string
  /** Intents bitmask; defaults to public messages. */
  readonly intents?: number
  readonly messageLimit?: number
}

interface QQPayload {
  op: number
  d?: unknown
  t?: string
  s?: number
}

interface QQEvent {
  id?: string
  content?: string
  timestamp?: string
  group_openid?: string
  author?: { user_openid?: string; member_openid?: string; bot?: boolean }
}

const DEFAULT_TOKEN = 'https://bots.qq.com/app/getAppAccessToken'
const DEFAULT_API = 'https://api.sgroup.qq.com'
/** GROUP_AND_C2C_EVENT */
const DEFAULT_INTENTS = 1 << 25

export class QQAdapter implements PlatformAdapter {
  readonly protocol = 'qq'
  readonly messageLimit: number
  readonly #appId: string
  readonly #secret: string
  readonly #tokenUrl: string
  readonly #apiBase: string
  readonly #gatewayUrl: string | undefined
  readonly #intents: number
  readonly #buffer: InboundMessage[] = []
  #accessToken: string | undefined
  #socket: WebSocket | undefined
  #heartbeat: ReturnType<typeof setInterval> | undefined

  constructor(options: QQOptions) {
    if (options.appId.trim().length === 0) throw new Error('qq: appId is empty')
    if (options.clientSecret.trim().length === 0) throw new Error('qq: clientSecret is empty')
    this.#appId = options.appId
    this.#secret = options.clientSecret
    this.#tokenUrl = options.tokenUrl ?? DEFAULT_TOKEN
    this.#apiBase = (options.apiBaseUrl ?? DEFAULT_API).replace(/\/$/, '')
    this.#gatewayUrl = options.gatewayUrl
    this.#intents = options.intents ?? DEFAULT_INTENTS
    this.messageLimit = options.messageLimit ?? 2000
  }

  /** Fetch (or refresh) the app access token. */
  async authenticate(): Promise<string> {
    const response = await fetch(this.#tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ appId: this.#appId, clientSecret: this.#secret }),
    })
    if (!response.ok) throw new Error(`qq token: ${response.status} ${await response.text()}`)
    const payload = (await response.json()) as { access_token?: string }
    if (payload.access_token === undefined) throw new Error('qq token: no access_token in the reply')
    this.#accessToken = payload.access_token
    return payload.access_token
  }

  async #discoverGateway(): Promise<string> {
    if (this.#gatewayUrl !== undefined) return this.#gatewayUrl
    const response = await fetch(`${this.#apiBase}/gateway`, {
      headers: { authorization: `QQBot ${this.#accessToken ?? ''}` },
    })
    if (!response.ok) throw new Error(`qq gateway: ${response.status} ${await response.text()}`)
    const payload = (await response.json()) as { url?: string }
    if (payload.url === undefined) throw new Error('qq gateway: no url in the reply')
    return payload.url
  }

  /** Connect, identify, and buffer inbound messages until the signal aborts. */
  async connect(signal?: AbortSignal): Promise<void> {
    await this.authenticate()
    const url = await this.#discoverGateway()
    const socket = new WebSocket(url)
    this.#socket = socket
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true })
      socket.addEventListener('error', () => reject(new Error('qq: gateway connection failed')), { once: true })
    })
    socket.addEventListener('message', (event: MessageEvent) => {
      this.#handle(JSON.parse(String(event.data)) as QQPayload)
    })
    signal?.addEventListener('abort', () => this.close(), { once: true })
  }

  #handle(payload: QQPayload): void {
    if (payload.op === 10) {
      const hello = payload.d as { heartbeat_interval?: number }
      this.#heartbeat = setInterval(() => {
        this.#socket?.send(JSON.stringify({ op: 1, d: null }))
      }, hello.heartbeat_interval ?? 30_000)
      this.#socket?.send(
        JSON.stringify({ op: 2, d: { token: `QQBot ${this.#accessToken ?? ''}`, intents: this.#intents } }),
      )
      return
    }
    if (payload.t !== 'C2C_MESSAGE_CREATE' && payload.t !== 'GROUP_AT_MESSAGE_CREATE') return
    const event = payload.d as QQEvent
    if (event.author?.bot === true) return
    const content = event.content ?? ''
    if (content.trim().length === 0) return
    const group = event.group_openid
    const author = event.author?.member_openid ?? event.author?.user_openid ?? ''
    this.#buffer.push({
      conversation: group !== undefined ? `group:${group}` : `user:${author}`,
      updateId: event.id ?? `${event.timestamp ?? Date.now()}`,
      sender: author,
      text: content,
    })
  }

  async poll(signal?: AbortSignal): Promise<InboundMessage[]> {
    if (signal?.aborted === true) return []
    return this.#buffer.splice(0, this.#buffer.length)
  }

  async send(conversation: string, text: string): Promise<void> {
    const isGroup = conversation.startsWith('group:')
    const id = conversation.slice(conversation.indexOf(':') + 1)
    const path = isGroup ? `/v2/groups/${id}/messages` : `/v2/users/${id}/messages`
    const response = await fetch(`${this.#apiBase}${path}`, {
      method: 'POST',
      headers: { authorization: `QQBot ${this.#accessToken ?? ''}`, 'content-type': 'application/json' },
      body: JSON.stringify({ content: text, msg_type: 0 }),
    })
    if (!response.ok) throw new Error(`qq send: ${response.status} ${await response.text()}`)
  }

  close(): void {
    if (this.#heartbeat !== undefined) clearInterval(this.#heartbeat)
    this.#heartbeat = undefined
    this.#socket?.close()
    this.#socket = undefined
  }
}
