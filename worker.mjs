import { DurableObject } from 'cloudflare:workers'
import { Game } from './lib/api.mjs'

export class Match extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    const db = ctx.storage
    this.game = new Game(
      {
        run: (q, ...p) => db.sql.exec(q, ...p),
        get: (q, ...p) => db.sql.exec(q, ...p).toArray()[0],
        transaction: (fn) => db.transactionSync(fn),
      },
      env
    )
  }
  async schedule() {
    const deadline = this.game.g.deadline
    if (deadline === this.scheduled) return
    this.scheduled = deadline
    if (deadline) await this.ctx.storage.setAlarm(deadline)
    else await this.ctx.storage.deleteAlarm()
  }
  async alarm() {
    this.scheduled = undefined
    this.game.tick()
    this.publish()
    await this.schedule()
  }
  updateMessage() {
    const { id, version } = this.game.g
    return JSON.stringify({ id, version })
  }
  publish() {
    if (this.published === this.game.g) return
    this.published = this.game.g
    const update = this.updateMessage()
    const sessions = new Set(this.game.g.sessions.map((session) => session.id))
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.readyState !== WebSocket.OPEN) continue
      if (sessions.has(socket.deserializeAttachment())) {
        try {
          socket.send(update)
        } catch {
          socket.close(1011, 'Update interrupted')
        }
      } else socket.close(1008, 'Session ended')
    }
  }
  subscribe(req, url) {
    if (req.method !== 'GET' || req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 })
    }
    const session = this.game.session(req)
    if (!session || req.headers.get('Origin') !== url.origin) {
      return new Response('Sign in to receive game updates', { status: 403 })
    }
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment(session.id)
    server.send(this.updateMessage())
    return new Response(null, { status: 101, webSocket: client })
  }
  webSocketMessage(socket) {
    socket.close(1008, 'Updates are read only')
  }
  webSocketClose(socket) {
    socket.close()
  }
  async fetch(req) {
    const url = new URL(req.url)
    if (url.pathname === '/api/updates') return this.subscribe(req, url)
    if (url.pathname === '/api/wipe-game') {
      const secret = this.env.GAME_WIPE_SECRET
      if (req.method !== 'POST' || !secret || secret.length < 32 ||
        req.headers.get('Authorization') !== 'Bearer ' + secret) {
        return new Response('Not found', { status: 404 })
      }
      this.game.clearGameData()
      this.publish()
      await this.schedule()
      return Response.json({ wiped: true }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const result = await this.game.fetch(req, {
      ip: req.headers.get('cf-connecting-ip'),
      websocketUpdates: true,
    })
    this.publish()
    await this.schedule()
    return result
  }
}
export default {
  fetch(req, env) {
    if (!new URL(req.url).pathname.startsWith('/api/')) return new Response('Not found', { status: 404 })
    return env.MATCH.getByName('private-group').fetch(req)
  },
}
