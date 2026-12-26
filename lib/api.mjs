import { advance, canViewFeedCheckIn, canViewPreviousFeedPhoto, command, lobby, migrateCheckpoints, migrateEliminations, migrateMentions, migratePinnedMessage, readyToResume, requireGame as check, uid, view } from './game.mjs'
import { loadCloudflareUsage } from './cloudflare-usage.mjs'

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
}
const json = (body, status = 200, extra = {}) =>
  Response.json(body, { status, headers: { ...headers, ...extra } })
const refs = (g) => {
  const ids = new Set(g.photos.map((photo) => photo.id))
  for (const archive of g.archives) {
    for (const photo of archive.photos ?? []) ids.add(photo.id)
    for (const event of [...(archive.events ?? []), ...(archive.feed ?? [])]) {
      if (event.photo) ids.add(event.photo)
      if (event.kind === 'chat' && event.icon) ids.add(event.icon)
      for (const { icon } of event.mentions ?? []) if (icon) ids.add(icon)
    }
  }
  return ids
}
const byKey = (g, key) => g.sessions.find((s) => s.key === key)
const sessionKey = (req) => req.headers.get('cookie')?.match(/(?:^|;\s*)cbr=([\da-f-]{36})(?:;|$)/)?.[1]
const uploads = ['icon', 'check', 'eliminate']

// Only accept bounded, single-frame baseline JPEGs from the canvas encoder.
export function jpeg(bytes) {
  const valid = (ok) => check(ok, 'Invalid JPEG. Retake the photo in your browser.')
  valid(
    bytes.length > 30 &&
      bytes.length <= 500000 &&
      bytes[0] === 255 &&
      bytes[1] === 216 &&
      bytes.at(-2) === 255 &&
      bytes.at(-1) === 217
  )
  let frame = false
  for (let i = 2; i < bytes.length - 2; ) {
    valid(bytes[i++] === 255)
    const marker = bytes[i++]
    const size = bytes[i] * 256 + bytes[i + 1]
    valid(size >= 2 && i + size <= bytes.length - 2)
    if (marker === 0xc0) {
      const h = bytes[i + 3] * 256 + bytes[i + 4],
        w = bytes[i + 5] * 256 + bytes[i + 6]
      valid(!frame && size >= 11 && h > 0 && w > 0 && Math.max(h, w) <= 1280)
      frame = true
    } else if (marker === 0xda) {
      valid(frame && size >= 8 && i + size < bytes.length - 2)
      for (let j = i + size; j < bytes.length - 2; j++) {
        if (bytes[j] === 255) {
          const code = bytes[++j]
          valid(code === 0 || (code >= 208 && code <= 215))
        }
      }
      return
    } else
      valid(
        [0xdb, 0xc4, 0xdd].includes(marker) ||
          (marker === 0xe0 &&
            size === 16 &&
            String.fromCharCode(...bytes.slice(i + 2, i + 6)) === 'JFIF')
      )
    i += size
  }
  valid(false)
}
async function body(req, limit) {
  check(Number(req.headers.get('content-length')) <= limit, 'Upload too large.', 413)
  const reader = req.body?.getReader()
  check(reader, 'Missing request body.')
  const result = new Uint8Array(limit)
  let offset = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (offset + value.length > limit) {
      await reader.cancel()
      check(false, 'Upload too large.', 413)
    }
    result.set(value, offset)
    offset += value.length
  }
  return result.slice(0, offset)
}
function parse(text) {
  try {
    return JSON.parse(text)
  } catch {
    check(false, 'Bad request.')
  }
}
function log(g, s, action, now) {
  g.revision++
  g.log = [...g.log, { id: uid(), actor: s.id, action, time: now }].slice(-100)
}
export class Game {
  constructor(db, env = {}) {
    this.db = db
    this.env = env
    this.rates = new Map()
    db.run('CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
    db.run('CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, bytes BLOB NOT NULL)')
    db.run('INSERT OR IGNORE INTO state VALUES (1,?)', JSON.stringify(lobby()))
    const saved = db.get('SELECT data FROM state WHERE id=1').data
    const g = migrateCheckpoints(JSON.parse(saved))
    this.g = migratePinnedMessage(migrateEliminations(migrateMentions(g)))
    if (JSON.stringify(this.g) !== saved) {
      this.g.version++
      this.save(this.g)
    }
    this.tick()
  }
  save(g, change = () => {}) {
    this.db.transaction(() => {
      change()
      this.db.run('UPDATE state SET data=? WHERE id=1', JSON.stringify(g))
    })
    this.g = g
  }
  clearGameData() {
    this.save(lobby(), () => this.db.run('DELETE FROM images'))
    this.rates.clear()
  }
  tick(now = Date.now()) {
    if (readyToResume(this.g) || (this.g.deadline && this.g.deadline <= now)) {
      const next = structuredClone(this.g)
      if (advance(next, now)) this.save(next)
    }
  }
  limit(name, max) {
    const now = Date.now()
    for (const [k, v] of this.rates) if (v.until <= now) this.rates.delete(k)
    const rate = this.rates.get(name) || { until: now + 60000, n: 0 }
    this.rates.set(name, rate)
    check(++rate.n <= max, 'Too many attempts. Wait a minute.', 429)
  }
  session(req) {
    return byKey(this.g, sessionKey(req))
  }
  async fetch(req, ctx = {}) {
    try {
      const url = new URL(req.url)
      const path = url.pathname.slice(5)
      const key = sessionKey(req)
      if (path === 'cloudflare-usage') {
        const session = byKey(this.g, key)
        check(req.method === 'POST' && req.headers.get('origin') === url.origin, 'Not found.', 404)
        check(session?.mod, 'Moderator only.', 403)
        const ownerKey = this.env.CF_USAGE_OWNER_KEY
        check(/^[0-9]{6}$/.test(ownerKey ?? '') && this.env.CF_ANALYTICS_TOKEN &&
          /^[a-f\d]{32}$/i.test(this.env.CF_ANALYTICS_ACCOUNT_ID ?? ''), 'Cloudflare usage is not configured.', 503)
        this.limit('usage:' + ctx.ip, 10)
        this.limit('usage:account', 12)
        check(req.headers.get('Authorization') === 'Bearer ' + ownerKey, 'Incorrect owner PIN.', 403)
        this.rates.delete('usage:account')
        const now = Date.now()
        const day = new Date(now).toISOString().slice(0, 10)
        if (this.usageSnapshot?.day !== day || this.usageSnapshot.until <= now) {
          this.usageSnapshot = { day, until: now + 300_000, result: loadCloudflareUsage(this.env, now).catch(() => null) }
        }
        const usage = await this.usageSnapshot.result
        check(usage, 'Cloudflare analytics could not be loaded. Check the token and try again in a few minutes.', 502)
        return json(usage)
      }
      this.tick()
      const state = (s, now) => ({
        ...view(this.g, s, now),
        joinUrl: ctx.joinUrl || url.origin + '/',
        realtime: !!this.env.local,
        websocketUpdates: ctx.websocketUpdates,
        mapsKey: s ? this.env.GOOGLE_MAPS_API_KEY : undefined,
        mapId: s ? this.env.GOOGLE_MAPS_MAP_ID : undefined,
      })
      if (req.method === 'GET') {
        const g = this.g,
          s = byKey(g, key)
        if (path === 'state') return json(state(s, Date.now()))
        check(s, 'Join the game first.', 401)
        if (path.startsWith('image/')) {
          const id = path.slice(6)
          check(
            s.mod || g.teams.some((t) => t.icon === id) || g.events.some((e) => e.photo === id) ||
              canViewFeedCheckIn(g, id) || canViewPreviousFeedPhoto(g, id),
            'Private photo.',
            403
          )
          const file = this.db.get('SELECT bytes FROM images WHERE id=?', id)
          check(file, 'Photo removed.', 404)
          return new Response(file.bytes, { headers: { ...headers, 'Content-Type': 'image/jpeg' } })
        }
        return json({ error: 'Not found.' }, 404)
      }
      check(req.method === 'POST' && path === 'action', 'Not found.', 404)
      check(
        req.headers.get('origin') === url.origin && req.headers.get('x-camera-br') === '1',
        'Invalid origin.',
        403
      )
      const photo = req.headers.get('content-type') === 'image/jpeg'
      let bytes, a
      if (photo) {
        const actor = byKey(this.g, key)
        check(actor, 'Join first.', 401)
        this.limit('photo:' + actor.id, 30)
        a = parse(req.headers.get('x-action'))
        bytes = await body(req, 500000)
      } else a = parse(new TextDecoder().decode(await body(req, 8192)))
      // Accept requests from clients that still have an older page open.
      if (a?.action === 'tag') a.action = 'eliminate'
      if (a?.action === 'setFeedMode' && a.mode === 'tags') a.mode = 'eliminations'
      check(
        a && typeof a.action === 'string' && uploads.includes(a.action) === photo,
        'Invalid command.'
      )
      // No asynchronous gaps from timestamp through commit, including after a slow upload.
      const now = Date.now()
      this.tick(now)
      const g = structuredClone(this.g)
      let s = byKey(g, key) || {}
      const cookieAttributes =
        '; Path=/; HttpOnly; SameSite=Strict' + (url.protocol === 'https:' ? '; Secure' : '')
      if (a.action === 'signOut') {
        if (s.id) {
          g.sessions = g.sessions.filter((session) => session.id !== s.id)
          if (s.mod) log(g, s, 'signed out', now)
          g.version++
          this.save(g)
        }
        return json({ state: state(undefined, now) }, 200, {
          'Set-Cookie': 'cbr=; Max-Age=0' + cookieAttributes,
        })
      }
      const signIn = ['redeem', 'join'].includes(a.action)
      if (signIn) this.limit('entry:' + ctx.ip, 50)
      const before = refs(g)
      let reply = {}
      if (a.action === 'join') {
        command(g, s, a, now)
        if (s.mod) log(g, s, 'signed in', now)
      } else if (a.action === 'redeem') {
        let player = null
        if (this.env.MOD_SECRET && a.token === this.env.MOD_SECRET && g.bootstrap !== a.token) {
          g.bootstrap = a.token
          g.sessions = g.sessions.filter((x) => !x.mod)
          g.invites = []
        } else {
          const invite = g.invites.find((i) => i.token === a.token && i.expires > now)
          check(invite, 'This invite has expired or was already used.', 403)
          g.invites = g.invites.filter((i) => i !== invite)
          player = invite.player
          check(!player || g.players.some((p) => p.id === player), 'This player was deleted.', 403)
        }
        if (player) g.sessions = g.sessions.filter((x) => x.player !== player)
        s = { id: uid(), key: uid(), mod: !player, player, time: now }
        g.sessions.push(s)
        if (s.mod) log(g, s, 'paired', now)
      } else {
        check(g.id === a.match, 'Game changed. Refresh and try again.', 409)
        check(s.id, 'Session ended. Rejoin the game.', 401)
        if (photo) {
          check(
            typeof a.request === 'string' && /^[a-f0-9-]{20,50}$/.test(a.request),
            'Missing upload ID.'
          )
          const prior = g.receipts[s.id + ':' + a.request]
          if (prior) return json({ state: state(s, now), receipt: prior })
          jpeg(bytes)
        }
        const chat = a.action === 'sendChat'
        if (s.mod && !chat)
          check(a.revision === g.revision, 'Another action changed the game. Review and try again.', 409)
        if (a.action === 'clearGameData') {
          check(s.mod, 'Moderator only.', 403)
          check(a.confirmation === 'DELETE', 'Type DELETE to confirm.', 400)
          this.clearGameData()
          return json({ state: state(undefined, now) }, 200, {
            'Set-Cookie': 'cbr=; Max-Age=0' + cookieAttributes,
          })
        }
        if (g.phase === 'finished' && !chat)
          check(['reset', 'invite', 'setFeedMode', 'pinChat', 'setLoginPin', 'restoreTeam'].includes(a.action), 'Game finished.')
        if (chat) this.limit('chat:' + s.id, 60)
        reply = command(g, s, a, now, bytes)
        if (s.mod && !chat) log(g, s, a.action, now)
        if (photo) g.receipts[s.id + ':' + a.request] = reply.receipt
      }
      g.version++
      const after = refs(g)
      this.save(g, () => {
        if (bytes && !before.has(reply.receipt))
          this.db.run('INSERT INTO images VALUES (?,?)', reply.receipt, bytes.buffer)
        for (const id of before) if (!after.has(id)) this.db.run('DELETE FROM images WHERE id=?', id)
      })
      const cookie = signIn
        ? { 'Set-Cookie': 'cbr=' + s.key + '; Max-Age=604800' + cookieAttributes }
        : {}
      return json({ state: state(s, now), ...reply }, 200, cookie)
    } catch (e) {
      if (!e.status) console.error('Game storage or request failure:', e.name)
      return json(
        { error: e.status ? e.message : 'Server error. Retry or call a safety stop.' },
        e.status || 500
      )
    }
  }
}
