import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { afterEach, describe, expect, it } from 'vitest'
import { QQAdapter } from '../src/qq.js'

let running: Server | undefined
let gateway: WebSocketServer | undefined

afterEach(() => {
  gateway?.close()
  gateway = undefined
  running?.close()
  running = undefined
})

async function mockPlatform(): Promise<{ port: number; sent: unknown[] }> {
  const sent: unknown[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      const url = req.url ?? ''
      const reply = (payload: unknown): void => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(payload))
      }
      if (url.includes('getAppAccessToken')) return reply({ access_token: 'app-token' })
      if (url.endsWith('/gateway')) {
        const { port } = server.address() as AddressInfo
        return reply({ url: `ws://127.0.0.1:${port}/websocket` })
      }
      if (url.includes('/messages')) {
        sent.push(JSON.parse(body))
        return reply({ id: 'm1' })
      }
      return reply({})
    })
  })
  running = server
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo

  gateway = new WebSocketServer({ server, path: '/websocket' })
  gateway.on('connection', (socket) => {
    socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 1000 } }))
    socket.on('message', (raw) => {
      const payload = JSON.parse(String(raw)) as { op: number }
      if (payload.op !== 2) return
      socket.send(
        JSON.stringify({
          op: 0,
          t: 'C2C_MESSAGE_CREATE',
          d: { id: '1000000000000000001', content: 'hi from user', author: { user_openid: 'u1' } },
        }),
      )
      socket.send(
        JSON.stringify({
          op: 0,
          t: 'GROUP_AT_MESSAGE_CREATE',
          d: { id: '1000000000000000002', content: 'hi from group', group_openid: 'g1', author: { member_openid: 'u2' } },
        }),
      )
      socket.send(
        JSON.stringify({
          op: 0,
          t: 'C2C_MESSAGE_CREATE',
          d: { id: '1000000000000000003', content: 'bot noise', author: { user_openid: 'b1', bot: true } },
        }),
      )
    })
  })
  return { port, sent }
}

describe('the QQ adapter against a mock platform', () => {
  it('authenticates, receives user and group messages, and ignores bots', async () => {
    const { port } = await mockPlatform()
    const adapter = new QQAdapter({
      appId: 'app',
      clientSecret: 'secret',
      tokenUrl: `http://127.0.0.1:${port}/app/getAppAccessToken`,
      apiBaseUrl: `http://127.0.0.1:${port}`,
    })
    await adapter.connect()
    await new Promise((resolve) => setTimeout(resolve, 200))
    const messages = await adapter.poll()
    adapter.close()
    expect(messages).toEqual([
      { conversation: 'user:u1', updateId: '1000000000000000001', sender: 'u1', text: 'hi from user' },
      { conversation: 'group:g1', updateId: '1000000000000000002', sender: 'u2', text: 'hi from group' },
    ])
  })

  it('routes a reply to the right endpoint', async () => {
    const { port, sent } = await mockPlatform()
    const adapter = new QQAdapter({
      appId: 'app',
      clientSecret: 'secret',
      tokenUrl: `http://127.0.0.1:${port}/app/getAppAccessToken`,
      apiBaseUrl: `http://127.0.0.1:${port}`,
    })
    await adapter.authenticate()
    await adapter.send('group:g1', 'to the group')
    await adapter.send('user:u1', 'to the user')
    expect(sent).toEqual([
      { content: 'to the group', msg_type: 0 },
      { content: 'to the user', msg_type: 0 },
    ])
  })

  it('refuses to construct without credentials', () => {
    expect(() => new QQAdapter({ appId: '', clientSecret: 'x' })).toThrow(/appId/)
    expect(() => new QQAdapter({ appId: 'a', clientSecret: ' ' })).toThrow(/clientSecret/)
  })
})
