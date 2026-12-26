import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { networkInterfaces } from 'node:os'
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Game } from './lib/api.mjs'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
if (existsSync('.env')) process.loadEnvFile('.env')
const port = Number(process.env.PORT || 8787)
const ips = Object.values(networkInterfaces())
  .flat()
  .filter(
    (x) =>
      x.family === 'IPv4' &&
      !x.internal &&
      /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.address)
  )
  .map((x) => x.address)
const hosts = ['localhost', '127.0.0.1', ...ips].map((x) => x + ':' + port)
const playerUrl = 'http://' + (ips[0] || '127.0.0.1') + ':' + port + '/'
mkdirSync('.local', { recursive: true })
const sqlite = new DatabaseSync(process.env.CBR_TEST === '1' ? ':memory:' : '.local/game.sqlite')
const game = new Game(
  {
    run: (q, ...p) => sqlite.prepare(q).run(...p),
    get: (q, ...p) => sqlite.prepare(q).get(...p),
    transaction(fn) {
      sqlite.exec('BEGIN IMMEDIATE')
      try {
        fn()
        sqlite.exec('COMMIT')
      } catch (e) {
        sqlite.exec('ROLLBACK')
        throw e
      }
    },
  },
  {
    local: true,
    GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY,
    GOOGLE_MAPS_MAP_ID: process.env.GOOGLE_MAPS_MAP_ID,
  }
)
const mime = {
  html: 'text/html; charset=utf-8',
  css: 'text/css',
  js: 'text/javascript',
  svg: 'image/svg+xml',
}
const subscribers = new Set()
let sentVersion = game.g.version
const changed = 'event: change\ndata: 1\n\n'
function publishChanges() {
  if (sentVersion === game.g.version) return
  sentVersion = game.g.version
  for (const stream of subscribers) stream.write(changed)
}
const server = createServer(async (req, res) => {
  const host = req.headers.host,
    ip = req.socket.remoteAddress
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (!hosts.includes(host) || !req.url.startsWith('/') || req.url.startsWith('//'))
    return res.writeHead(403).end()
  try {
    const url = new URL(req.url, 'http://' + host)
    if (url.host !== host) return res.writeHead(403).end()
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
      })
      subscribers.add(res)
      res.on('close', () => subscribers.delete(res))
      res.write(changed)
      return
    }
    if (url.pathname.startsWith('/api/')) {
      const init = { method: req.method, headers: req.headers }
      if (req.method === 'POST') Object.assign(init, { body: req, duplex: 'half' })
      const local = ip === '127.0.0.1' && ['localhost', '127.0.0.1'].includes(url.hostname)
      const reply = await game.fetch(new Request(url, init), {
        ip,
        joinUrl: local ? playerUrl : url.origin + '/',
      })
      publishChanges()
      res.writeHead(reply.status, Object.fromEntries(reply.headers))
      res.end(new Uint8Array(await reply.arrayBuffer()))
      return
    }
    const path = url.pathname === '/' ? '/index.html' : url.pathname
    const type = mime[path.split('.').pop()]
    if (!type || !/^\/[a-zA-Z0-9_\/-]+\.(js|html|css|svg)$/.test(path)) return res.writeHead(404).end()
    const file = readFileSync('public' + path)
    res
      .writeHead(200, {
        'Content-Type': type,
        'Cache-Control': path.startsWith('/vendor/') ? 'public, max-age=86400' : 'no-cache',
      })
      .end(file)
  } catch (e) {
    res.writeHead(e.code === 'ENOENT' ? 404 : 400).end('Unavailable')
  }
})
server.on('error', (e) => {
  console.error(e.message)
  process.exit(1)
})
server.listen(port, '0.0.0.0', () => {
  console.log('Local game: http://localhost:' + port + '/ (enter mod to moderate)')
  for (const ip of ips) console.log('Players on the same trusted LAN: http://' + ip + ':' + port + '/')
  console.log('Ctrl+C to stop. HTTP is for trusted local testing only.')
})
setInterval(() => {
  game.tick()
  publishChanges()
}, 500).unref()
setInterval(() => {
  for (const stream of subscribers) stream.write(': keepalive\n\n')
}, 20_000).unref()
