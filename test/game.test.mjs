import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { Game, jpeg } from '../lib/api.mjs'
import { uid } from '../lib/game.mjs'
import { newFeedItemIds, opposingTeams, render, teams } from '../public/views.js'

const sample = Uint8Array.from(
  Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAAKAAwDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJVAA//Z',
    'base64'
  )
)
const origin = 'http://localhost:8787'
const withoutNameFormatting = (html) => html
  .replace(/<img class="team-icon"[^>]*>/g, '')
  .replace(/<strong class="team-name">([^<]*)<\/strong>|<span class="player-name">([^<]*)<\/span>/g,
    (_, team, player) => team ?? player)
function fixture(env = {}) {
  const sql = new DatabaseSync(':memory:')
  const db = {
    run: (q, ...p) => sql.prepare(q).run(...p),
    get: (q, ...p) => sql.prepare(q).get(...p),
    transaction(fn) {
      sql.exec('BEGIN')
      try {
        fn()
        sql.exec('COMMIT')
      } catch (e) {
        sql.exec('ROLLBACK')
        throw e
      }
    },
  }
  const game = new Game(db, { local: true, ...env })
  function client() {
    let cookie = ''
    async function send(a = {}, expected = 200, path = 'action') {
      const headers = { origin, cookie, 'X-Camera-BR': '1' }
      const req = { headers, method: path === 'action' ? 'POST' : 'GET' }
      if (req.method === 'POST') {
        const payload = JSON.stringify({
          match: game.g.id,
          revision: game.g.revision,
          turn: game.g.turn,
          request: uid(),
          ...(a.action === 'join' ? { pin: '1111' } : {}),
          ...a,
        })
        if (['check', 'eliminate', 'icon', 'tag'].includes(a.action)) {
          headers['Content-Type'] = 'image/jpeg'
          headers['X-Action'] = payload
          req.body = sample
        } else req.body = payload
      }
      const result = await game.fetch(new Request(origin + '/api/' + path, req), { ip: 'test' })
      cookie = result.headers.get('Set-Cookie')?.split(';')[0] || cookie
      const value = result.headers.get('content-type').includes('json')
        ? await result.json()
        : new Uint8Array(await result.arrayBuffer())
      assert.equal(result.status, expected, JSON.stringify(value).slice(0, 180))
      return value
    }
    send.read = (path = 'state', status = 200) => send({}, status, path)
    return send
  }
  return { game, db, client, host: client(), a: client(), b: client() }
}
async function setup() {
  const f = fixture()
  const { game, a, b, host } = f
  await host({ action: 'join', name: 'mod' })
  await host({ action: 'saveTeam', name: 'Team 1' })
  await host({ action: 'saveTeam', name: 'Team 2' })
  const [one, two] = game.g.teams
  for (const [user, name, t] of [
    [a, 'Sam', one],
    [b, 'Mo', two],
  ]) {
    await user({ action: 'join', name })
    await user({ action: 'team', team: t.id })
  }
  f.queue = () => host({ action: 'queueCheckpoint', placeId: 'test-landmark' })
  f.begin = async (options = {}) => {
    const photos = []
    for (const team of game.g.teams.filter((t) => game.g.players.some((p) => p.team === t.id))) {
      photos.push(team.icon || (await host({ action: 'icon', team: team.id })).receipt)
    }
    await host({ action: 'start', photos, ...options })
  }
  f.start = async (options) => {
    await f.queue()
    await f.begin(options)
    game.tick(game.g.deadline)
    assert.equal(game.g.phase, 'live')
  }
  return f
}
test('the Game PIN is required, moderator-controlled, and survives reset', async () => {
  const { game, host, a, b, db } = fixture()
  assert.match(render(await host.read(), 'Game'), /<label>Game PIN\s*<input[^>]*name="pin"/)
  assert.equal((await host({ action: 'join', name: 'mod', pin: undefined }, 403)).error, 'Incorrect Game PIN.')
  await host({ action: 'join', name: 'mod' })
  await a({ action: 'join', name: 'Sam' })
  await a({ action: 'setLoginPin', pin: '0072' }, 403)
  await host({ action: 'setLoginPin', pin: '12a' }, 400)
  await host({ action: 'setLoginPin', pin: 72 }, 400)
  const { state } = await host({ action: 'setLoginPin', pin: '0072' })
  assert.equal(state.loginPin, undefined)
  assert.equal((await a.read()).loginPin, undefined)
  assert.equal(game.g.loginPin, '0072')
  await b({ action: 'join', name: 'Mo' }, 403)
  await b({ action: 'join', name: 'Mo', pin: '72' }, 403)
  await host({ action: 'reset', keep: false })
  assert.equal(new Game(db).g.loginPin, '0072')
  await b({ action: 'join', name: 'Mo', pin: '0072' })
})
test('wiping game data removes stored photos, sessions, and archives', async () => {
  const { game, host, a, db, start } = await setup()
  await start()
  const { receipt } = await a({ action: 'check', id: game.g.checkpoints[0].id })
  assert.ok(db.get('SELECT bytes FROM images WHERE id=?', receipt))
  await host({ action: 'reset', keep: true })
  await host({ action: 'setLoginPin', pin: '1702' })
  const previousGame = game.g.id
  assert.equal(game.g.archives.length, 1)
  assert.ok(db.get('SELECT bytes FROM images WHERE id=?', game.g.teams[0].icon))
  assert.match(render(await host.read(), 'History'), /data-do="clearGameData"/)
  await a({ action: 'clearGameData', confirmation: 'DELETE' }, 403)
  await host({ action: 'clearGameData', confirmation: 'delete' }, 400)
  assert.equal(game.g.id, previousGame)
  const deleted = await host({ action: 'clearGameData', confirmation: 'DELETE' })
  assert.equal(deleted.state.mod, undefined)
  const { g } = new Game(db, { local: true })
  assert.notEqual(g.id, previousGame)
  assert.equal(g.phase, 'lobby')
  assert.equal(g.loginPin, '1111')
  for (const records of [g.sessions, g.players, g.teams, g.archives, g.photos, g.chat])
    assert.deepEqual(records, [])
  assert.equal(db.get('SELECT count(*) AS total FROM images').total, 0)
  assert.equal((await host.read()).mod, undefined)
})
test('a fresh reset remembers the previous match settings without keeping its teams or round state', async () => {
  const { game, db, host, begin } = await setup()
  await host({ action: 'settings', seconds: 135, immunity: 30, meeting: 'Meet at the entrance', boundary: 'Stay on level 1' })
  await host({ action: 'setMallMode', placeId: 'test-mall' })
  await host({ action: 'setFeedMode', mode: 'checkIns' })
  await host({ action: 'setUpcomingRound', count: 2, seconds: 135, allCheckedInSeconds: 0, prompt: 'Include a sign' })
  await host({ action: 'setRoundOverride', round: 2, count: 3, seconds: 90 })
  await begin({ immunity: 45, freeMisses: 0 })
  for (const placeId of ['first-checkpoint', 'second-checkpoint', 'future-checkpoint']) {
    await host({ action: 'queueCheckpoint', placeId, mallPlaceId: 'test-mall' })
  }
  game.tick(game.g.deadline)
  assert.equal(game.g.round, 1)
  const previousSettings = { ...game.g.settings }
  const { state: lobby } = await host({ action: 'reset', keep: false })
  assert.deepEqual(lobby.settings, previousSettings)
  assert.equal(lobby.checkpointsPerRound, 2)
  assert.equal(lobby.allCheckedInSeconds, 0)
  assert.equal(lobby.upcomingPrompt, 'Include a sign')
  assert.equal(lobby.mallPlaceId, 'test-mall')
  assert.equal(lobby.feedMode, 'checkIns')
  assert.deepEqual(lobby.roundOverrides, {})
  for (const records of [lobby.teams, lobby.players, lobby.checkpoints, lobby.queue]) assert.deepEqual(records, [])
  assert.match(render(lobby, 'Queue'), /name="immunity"[^>]*value="45"[\s\S]*name="freeMisses"[^>]*value="0"/)
  assert.deepEqual(new Game(db).g.settings, previousSettings)
})
test('account usage requires the moderator and owner PIN, and caches Cloudflare totals', async (t) => {
  const ownerKey = '004172'
  const { game, host, a } = fixture({
    CF_ANALYTICS_ACCOUNT_ID: 'a'.repeat(32),
    CF_ANALYTICS_TOKEN: 'test-token',
    CF_USAGE_OWNER_KEY: ownerKey,
  })
  await host({ action: 'join', name: 'mod' })
  await a({ action: 'join', name: 'Sam' })
  const request = (session, key) => game.fetch(new Request(origin + '/api/cloudflare-usage', {
    method: 'POST',
    headers: { origin, cookie: 'cbr=' + session.key, Authorization: 'Bearer ' + key },
  }), { ip: 'test' })
  const [mod, player] = game.g.sessions
  const upstream = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.cloudflare.com/client/v4/graphql')
    assert.equal(options.headers.Authorization, 'Bearer test-token')
    const { variables } = JSON.parse(options.body)
    assert.match(variables.today, /T00:00:00\.000Z$/)
    return Response.json({ data: { viewer: { accounts: [{
      workersInvocationsAdaptive: [{ sum: { requests: 1234 } }],
      durableObjectsStorageGroups: [{ max: { storedBytes: 98765 }, dimensions: { datetimeHour: '2026-01-01T01:00:00Z' } }],
    }] } } })
  })
  assert.equal((await request(player, ownerKey)).status, 403)
  assert.equal((await request(mod, 'wrong')).status, 403)
  assert.equal(upstream.mock.callCount(), 0)
  const response = await request(mod, ownerKey)
  const usage = await response.json()
  assert.equal(response.status, 200)
  assert.equal(usage.requests, 1234)
  assert.equal(usage.storedBytes, 98765)
  assert.deepEqual(await (await request(mod, ownerKey)).json(), usage)
  assert.equal(upstream.mock.callCount(), 1)
})
test('JPEG bounds and metadata', () => {
  jpeg(sample)
  assert.throws(() => jpeg(new Uint8Array(500001)))
  assert.throws(() => jpeg(sample.slice(0, -8)))
  const exif = sample.slice()
  exif[3] = 225
  assert.throws(() => jpeg(exif))
})
test('name-based sign-in, one-time transfer, hidden queue and stale edits', async () => {
  const { game, client, a, b, host, queue } = await setup()
  const sam = client()
  assert.equal((await sam({ action: 'join', name: '  sAm ' })).state.me, (await a.read()).me)
  assert.equal((await client()({ action: 'join', name: ' MOD ' })).state.mod, true)
  assert.equal(game.g.players.length, 2)
  await a({ action: 'reset' }, 403)
  await b({ action: 'saveTeam', team: game.g.teams[0].id, name: 'Wrong' }, 403)
  await queue()
  assert.equal((await a.read()).queue, undefined)
  assert.equal((await a.read()).pool, undefined)
  assert.equal((await a.read()).sessions, undefined)
  await host({ action: 'pinChat', id: null, revision: -1 }, 409)
  const { token } = await host({ action: 'invite', player: game.g.players[0].id })
  const phone = client()
  await phone({ action: 'redeem', token })
  await client()({ action: 'redeem', token }, 403)
  assert.equal((await a.read()).me, undefined)
  assert.equal((await phone.read()).me, game.g.players[0].id)
})
test('players can always join and new arrivals spectate once the match starts', async () => {
  const { game, client, a, host, start } = await setup()
  const sam = (await a.read()).me
  assert.equal((await client()({ action: 'join', name: 'Sam' })).state.me, sam)
  await client()({ action: 'join', name: 'New player' })
  assert.doesNotMatch(render(await host.read(), 'Game'), /Close joining|Open joining/)

  await start()
  assert.equal((await client()({ action: 'join', name: 'sam' })).state.me, sam)
  assert.equal((await client()({ action: 'join', name: 'mod' })).state.mod, true)
  const late = client()
  const { state } = await late({ action: 'join', name: 'Late player' })
  assert.match(render(state, 'Game'), /spectating/)
  await late({ action: 'team', team: game.g.teams[0].id }, 400)
  assert.equal(game.g.players.length, 4)
})
test('deleting a player removes their roster entry and all their sessions', async () => {
  const { host, a, b, client } = await setup()
  const id = (await a.read()).me
  const otherDevice = client()
  await otherDevice({ action: 'join', name: 'Sam' })
  const { token } = await host({ action: 'invite', player: id })
  await b({ action: 'removePlayer', id }, 403)
  await host({ action: 'removePlayer', id })

  assert.ok(!(await host.read()).players.some((p) => p.id === id))
  assert.equal((await a.read()).me, undefined)
  assert.equal((await otherDevice.read()).me, undefined)
  await client()({ action: 'redeem', token }, 403)
})
test('a new lobby starts without teams, players can add them, and only moderators can delete them', async () => {
  const { game, a, host } = fixture()
  await host({ action: 'join', name: 'mod' })
  const { state } = await a({ action: 'join', name: 'Sam' })
  assert.deepEqual(state.teams, [])
  const lobby = render(state, 'Game')
  assert.match(lobby, /data-do="viewTeams"[\s\S]*<span>0 teams<\/span>/)
  assert.match(lobby, /aria-label="Team status"[\s\S]*You’re not on a team[\s\S]*Choose a team →/)
  assert.doesNotMatch(lobby, /aria-label="Round status"/)
  assert.doesNotMatch(lobby, /No teams yet\.|Add team|<article/)
  assert.match(teams(state), /Add team[\s\S]*No teams yet\./)
  await a({ action: 'saveTeam', name: 'New team' })
  const created = game.g.teams.find((t) => t.name === 'New team')
  assert.ok(created)
  const moderator = await host.read()
  for (const tab of ['Game', 'Queue']) {
    const page = render(moderator, tab)
    assert.match(page, /data-do="viewTeams"[\s\S]*<span>1 team<\/span>/)
    assert.doesNotMatch(page, /Rename team|Delete team|<article/)
  }
  assert.match(teams(moderator), /Rename team[\s\S]*Delete team/)
  assert.doesNotMatch(teams(await a.read()), /Delete team/)
  await a({ action: 'removeTeam', id: created.id }, 403)
  await host({ action: 'removeTeam', id: created.id })
  assert.ok(!game.g.teams.some((t) => t.id === created.id))
})
test('Google landmarks queue as place IDs and keep walking links without storing search data', async () => {
  const { game, host, a, begin } = await setup()
  const placeId = 'example-place-id'
  await host({ action: 'queueCheckpoint', lat: -37.81, lng: 144.96 }, 400)
  await host({ action: 'queueCheckpoint', placeId, lat: -37.81, lng: 144.96 })
  const [checkpoint] = game.g.queue
  assert.equal(checkpoint.placeId, placeId)
  assert.equal(checkpoint.lat, undefined)
  assert.equal(checkpoint.lng, undefined)
  assert.equal(checkpoint.note, undefined)
  await host({ action: 'queueCheckpoint', placeId }, 400)
  assert.equal((await a.read()).queue, undefined)

  await begin()
  game.tick(game.g.deadline)
  const player = await a.read()
  const gamePage = render(player, 'Game')
  const checkpointPage = render(player, 'Checkpoints')
  assert.match(gamePage, /<div class="game-feed-header"><aside[\s\S]*<\/aside><div class="game-header-tools"><button[^>]*data-do="viewTeams"[^>]*>\s*<span class="teams-left"><span>2 teams left<\/span>[\s\S]*<small>View teams →<\/small><\/button><button[^>]*data-do="filterChat"[^>]*>Hide chat<\/button><\/div><\/div>\s*<section class="event-feed">/)
  assert.doesNotMatch(gamePage, /<h2>Feed<\/h2>/)
  const teamIcons = gamePage.match(/class="teams-left-icons"[^>]*>(.*?)<\/span>/)[1]
  for (const team of player.teams) assert.ok(teamIcons.includes(`/api/image/${team.icon}`))
  assert.match(gamePage, /<div class="game-dock"><form id="feed-chat"[\s\S]*<\/form><button[^>]*data-do="gamePhoto"[^>]*>Upload photo<\/button><nav>/)
  assert.doesNotMatch(gamePage, /id="live-checkpoint-map"|unread-count|<h2>Teams<\/h2>/)
  assert.match(checkpointPage, /destination_place_id=example-place-id/)
  assert.doesNotMatch(checkpointPage, /data-place-floor|· Level /)
  assert.match(checkpointPage, /id="live-checkpoint-map"/)
  assert.doesNotMatch(checkpointPage, /id="feed-chat"|<h2>Teams<\/h2>/)
  assert.match(checkpointPage, /class="game-dock">[\s\S]*Upload photo<\/button><nav><button[^>]*data-id="Game">Game<\/button><button[^>]*data-id="Checkpoints" class="selected" aria-current="page">Checkpoints<\/button><\/nav>/)
  const moderatorState = await host.read()
  const moderatorGame = render(moderatorState, 'Game')
  assert.match(moderatorGame, /Current round checkpoints[\s\S]*destination_place_id=example-place-id[\s\S]*<\/aside>/)
  assert.match(moderatorGame, /<div class="game-feed-header"><aside[\s\S]*<\/aside><div class="game-header-tools"><button[^>]*data-do="viewTeams"[^>]*>/)
  for (const tab of ['Game', 'Checkpoints', 'History']) {
    assert.doesNotMatch(render(moderatorState, tab), /class="event-feed"|id="feed-chat"|data-do="filterChat"/)
  }
  assert.doesNotMatch(moderatorGame, /class="checkpoint-card"/)
  await a({ action: 'check', id: checkpoint.id })
  assert.equal((await host.read()).checks[0].checkpointName, 'Checkpoint 1')
  assert.equal((await host.read()).checks[0].placeId, placeId)
  assert.match(render(await host.read(), 'Queue'), /data-place-name="example-place-id" data-place-fallback="Checkpoint 1" data-defer-place-name>Loading landmark…/)
})
test('saved checkpoint fields are migrated on load without losing the round or photo', async () => {
  const { game, db, host, a, queue, start } = await setup()
  await start()
  await queue()
  const [checkpoint] = game.g.checkpoints
  const { receipt } = await a({ action: 'check', id: checkpoint.id })
  const old = structuredClone(game.g)
  old.spots = old.checkpoints
  old.spotsPerRound = old.checkpointsPerRound
  delete old.checkpoints
  delete old.checkpointsPerRound
  const [check] = old.checks
  check.spot = check.checkpointId
  check.spotName = check.checkpointName
  delete check.checkpointId
  delete check.checkpointName
  old.log.at(-1).action = 'queueSpot'
  db.run('UPDATE state SET data=? WHERE id=1', JSON.stringify(old))

  const migrated = new Game(db, { local: true })
  const saved = JSON.parse(db.get('SELECT data FROM state WHERE id=1').data)
  assert.equal(saved.id, old.id)
  assert.equal(saved.deadline, old.deadline)
  assert.deepEqual(saved.checkpoints, [checkpoint])
  assert.deepEqual(saved.queue, old.queue)
  assert.equal(saved.log.at(-1).action, 'queueCheckpoint')
  assert.equal(saved.spots, undefined)
  assert.deepEqual(saved.checks, game.g.checks)
  const moderator = saved.sessions.find((session) => session.mod)
  const response = await migrated.fetch(new Request(origin + '/api/state', {
    headers: { cookie: 'cbr=' + moderator.key },
  }), { ip: 'test' })
  const state = await response.json()
  assert.equal(state.checkpointsPerRound, 1)
  assert.equal(state.spotsPerRound, undefined)
  assert.equal(state.checks[0].checkpointId, checkpoint.id)
  assert.equal(state.checks[0].photo, receipt)
  assert.deepEqual(db.get('SELECT bytes FROM images WHERE id=?', receipt).bytes, sample)
  assert.equal(new Game(db).g.version, saved.version)
})
test('a checkpoint in a multi-storey building keeps its level on the city map', async () => {
  const { host, a, begin, game } = await setup()
  const place = { action: 'queueCheckpoint', placeId: 'office-tower-cafe' }
  await host({ ...place, floor: '<invalid>' }, 400)
  await host({ ...place, floor: '12' })
  assert.equal((await host.read()).queue[0].floor, '12')
  await begin()
  game.tick(game.g.deadline)
  for (const client of [a, host]) {
    const page = render(await client.read(), 'Checkpoints')
    assert.match(page, /data-place-floor="12">Loading landmark… · Level 12</)
  }
})
test('mall mode scopes the queue and cannot replace a play area with queued checkpoints', async () => {
  const { host, a, begin, game } = await setup()
  const mallPlaceId = 'test-mall'
  await a({ action: 'setMallMode', placeId: mallPlaceId }, 403)
  await host({ action: 'setMallMode', placeId: mallPlaceId })
  assert.equal((await a.read()).mallPlaceId, mallPlaceId)
  await host({ action: 'queueCheckpoint', placeId: 'outside' }, 400)
  await host({ action: 'queueCheckpoint', placeId: mallPlaceId, mallPlaceId }, 400)
  await host({ action: 'queueCheckpoint', placeId: 'inside', mallPlaceId, floor: '<invalid>' }, 400)
  await host({ action: 'queueCheckpoint', placeId: 'inside', mallPlaceId, floor: 'B2' })
  assert.equal((await host.read()).queue[0].floor, 'B2')
  await host({ action: 'setMallMode', placeId: null }, 400)
  await begin()
  game.tick(game.g.deadline)
  assert.match(render(await a.read(), 'Checkpoints'), /data-place-floor="B2">Loading landmark… · Level B2</)
  await host({ action: 'setMallMode', placeId: null }, 400)
})
test('custom maps use the server directory, keep the queue private and retain walking links without a Maps key', async () => {
  const { host, a, begin, game, db } = await setup()
  const customMapId = 'emporium-melbourne'
  const mode = { action: 'setMallMode', customMapId }
  const add = { action: 'queueCheckpoint', storeId: customMapId + '-G-uniqlo' }
  await host(add, 400)
  await a(mode, 403)
  await host({ ...mode, customMapId: 'unknown' }, 400)
  await host({ ...mode, placeId: 'mall' }, 400)
  await host({ action: 'setMallMode', placeId: 'mall' })
  await host(mode)
  const lobby = await a.read()
  assert.equal(lobby.mallPlaceId, null)
  assert.equal(lobby.customMapId, customMapId)
  assert.match(render(lobby, 'Checkpoints'), /live-checkpoint-map/)
  await a(add, 403)
  await host({ action: 'queueCheckpoint', placeId: 'fake' }, 400)
  await host({ ...add, storeId: 'invalid' }, 400)
  await host({ ...add, name: 'Fake name', floor: 'B5' })
  await host(add, 400)
  await host({ action: 'setMallMode', placeId: null }, 400)
  const [queued] = (await host.read()).queue
  assert.equal(queued.name, 'UNIQLO')
  assert.equal(queued.floor, 'G')
  assert.equal(queued.placeId, undefined)
  assert.equal((await a.read()).queue, undefined)
  await host({ action: 'removeQueuedCheckpoint', id: queued.id })
  await host({ action: 'setMallMode', placeId: null })
  assert.equal((await a.read()).customMapId, null)
  await host(mode)
  await host({ action: 'setUpcomingRound', count: 2, seconds: 90 })
  await host(add)
  await host({ ...add, storeId: customMapId + '-LG-uniqlo' })
  await begin()
  game.tick(game.g.deadline)
  const player = await a.read()
  const cards = render(player, 'Checkpoints')
  assert.ok(cards.indexOf('UNIQLO · Level LG') < cards.indexOf('UNIQLO · Level G'))
  assert.match(cards, /data-do="locateStore"/)
  assert.match(cards, /destination=UNIQLO%2C\+Emporium\+Melbourne%2C\+287\+Lonsdale/)
  assert.doesNotMatch(cards, /destination_place_id|data-place-name|undefined|data-do="queueStore"/)
  assert.match(render(player, 'Game'), /UNIQLO · Level LG/)
  await host(add, 400)
  await host({ action: 'setMallMode', placeId: null }, 400)
  const { receipt } = await a({ action: 'check', id: player.checkpoints[0].id })
  assert.match(render(await host.read(), 'Queue'), /UNIQLO · Level G/)
  await host({ action: 'reviewCheck', id: receipt, approve: true })
  assert.match(render(await a.read(), 'Game'), /checked in at UNIQLO · Level G/)
  assert.deepEqual(new Game(db).g.checkpoints, player.checkpoints)
  await host({ action: 'reset', keep: true })
  assert.equal((await a.read()).customMapId, customMapId)
})

test('switching custom maps in the lobby rejects previous locations and supports street-level rounds', async () => {
  const { host, a, begin, game } = await setup()
  const select = (customMapId, status) => host({ action: 'setMallMode', customMapId }, status)
  const add = (storeId, status) => host({ action: 'queueCheckpoint', storeId }, status)
  await select('royal-arcade')
  await add('royal-arcade-G-koko-black')
  await select('bourke-street-mall', 400)
  await host({ action: 'removeQueuedCheckpoint', id: (await host.read()).queue[0].id })
  await select('bourke-street-mall')
  await add('royal-arcade-G-koko-black', 400)
  await add('bourke-street-mall--royal-arcade')
  await begin()
  game.tick(game.g.deadline)
  const player = await a.read()
  assert.equal(player.customMapId, 'bourke-street-mall')
  assert.equal(player.checkpoints[0].floor, '')
  const html = render(player, 'Checkpoints')
  assert.match(html, /Royal Arcade<\/h3>/)
  assert.match(html, /335\+Bourke\+Street/)
  assert.doesNotMatch(html, /Royal Arcade · Level|This floor only/)
})

test('rounds consume checkpoints in queue order and wait for a full group', async () => {
  const { game, host, a, begin } = await setup()
  await a({ action: 'setUpcomingRound', count: 2, seconds: 300 }, 403)
  await host({ action: 'setUpcomingRound', count: 2, seconds: 300 })
  for (const placeId of ['first', 'second', 'third'])
    await host({ action: 'queueCheckpoint', placeId })
  await begin()
  game.tick(game.g.deadline)
  assert.deepEqual(game.g.checkpoints.map((s) => s.placeId), ['first', 'second'])
  assert.deepEqual(game.g.queue.map((s) => s.placeId), ['third'])

  game.tick(game.g.deadline)
  assert.equal(game.g.phase, 'waiting')
  assert.match(render(await host.read(), 'Queue'), /checkpoints are incomplete: 1 of 2 queued/)
  assert.equal(game.g.deadline, null)
  const resumed = await host({ action: 'setUpcomingRound', count: 1, seconds: 120 })
  assert.equal(resumed.state.phase, 'live')
  assert.equal(resumed.state.deadline - resumed.state.now, 120_000)
  assert.deepEqual(game.g.checkpoints.map((s) => s.placeId), ['third'])
  assert.deepEqual(game.g.queue, [])
})
test('per-round settings override queue readiness and timers without changing later defaults', async () => {
  const { game, db, host, a, begin, queue } = await setup()
  const override = { action: 'setRoundOverride', round: 1, count: 2, seconds: 90 }
  await a(override, 403)
  await host({ ...override, count: 9 }, 400)
  await host(override)
  await host({ ...override, round: 2, count: null, seconds: 180 })
  await host({ ...override, round: 2, count: null, seconds: null })
  await host({ action: 'setUpcomingRound', count: 1, seconds: 240 })
  assert.deepEqual(new Game(db).g.roundOverrides, { 1: { count: 2, seconds: 90 } })
  assert.equal((await a.read()).roundOverrides, undefined)

  await queue()
  await begin()
  game.tick(game.g.deadline)
  assert.equal(game.g.phase, 'waiting')
  assert.match(render(await host.read(), 'Queue'), /1 of 2 queued/)
  const { state } = await host({ action: 'queueCheckpoint', placeId: 'second' })
  assert.equal(state.round, 1)
  assert.equal(state.deadline - state.now, 90_000)
  assert.deepEqual(state.checkpoints.map((spot) => spot.placeId), ['test-landmark', 'second'])
  await host({ ...override, seconds: 200 }, 400)

  await host({ action: 'pause' })
  await host({ action: 'queueCheckpoint', placeId: 'replacement-one' })
  await host({ action: 'replace' }, 400)
  await host({ action: 'queueCheckpoint', placeId: 'replacement-two' })
  const replacement = await host({ action: 'replace' })
  assert.equal(replacement.state.checkpoints.length, 2)
  assert.equal(replacement.state.deadline - replacement.state.now, 90_000)

  await host({ action: 'queueCheckpoint', placeId: 'next-round' })
  const next = await host({ action: 'skipRound' })
  assert.equal(next.state.round, 2)
  assert.equal(next.state.deadline - next.state.now, 240_000)
  assert.deepEqual(next.state.checkpoints.map((spot) => spot.placeId), ['next-round'])
  assert.deepEqual(next.state.roundOverrides, {})
})

test('unread items count new events and messages once, including a newly pinned message', () => {
  const old = { id: 'old', kind: 'chat' }
  const pinnedMessage = { id: 'pinned', kind: 'chat' }
  const previous = { feed: [old] }
  const current = {
    pinnedMessage,
    feed: [
      { id: 'round', kind: 'roundStart' },
      { photo: 'photo', kind: 'checkIn' },
      { id: 'chat', kind: 'chat' },
      pinnedMessage, old,
      { photo: 'archived', kind: 'elimination', archived: true },
    ],
  }
  assert.deepEqual(newFeedItemIds(previous, current, false), new Set(['round', 'photo', 'chat', 'pinned']))
  assert.deepEqual(newFeedItemIds(previous, current, true), new Set(['round', 'photo', 'pinned']))
  assert.equal(newFeedItemIds(current, current, false).size, 0)
  assert.deepEqual(newFeedItemIds(current, { ...current, pinnedMessage: old }, false), new Set(['old']))
})

test('the player Game counter leaves the selected tab unchanged', async () => {
  const { a, host, start } = await setup()
  await start()
  const player = await a.read()
  const checkpoints = render(player, 'Checkpoints', 3)
  assert.match(checkpoints, /data-id="Game" aria-label="Game, 3 unread updates">Game<span class="unread-count">3<\/span><\/button>/)
  assert.match(checkpoints, /data-id="Checkpoints" class="selected" aria-current="page">Checkpoints<\/button>/)
  assert.equal(checkpoints.match(/aria-current="page"/g).length, 1)
  assert.match(render(player, 'Checkpoints', 1), /aria-label="Game, 1 unread update"/)
  const game = render(player, 'Game', 3)
  assert.match(game, /data-id="Game" class="selected" aria-current="page">Game<\/button>/)
  assert.doesNotMatch(game, /unread-count/)
  assert.doesNotMatch(render(await host.read(), 'Checkpoints', 3), /unread-count/)
})

test('a round announcement lists its revealed checkpoints and links players to the checkpoint page', async () => {
  const { host, a, begin } = await setup()
  await host({ action: 'setFeedMode', mode: 'off' })
  await host({ action: 'setUpcomingRound', count: 2, seconds: 120 })
  await host({ action: 'queueCheckpoint', placeId: 'first-place' })
  await begin()
  await host({ action: 'endRound' })
  const waiting = await a.read()
  assert.equal(waiting.phase, 'waiting')
  assert.deepEqual(waiting.feed.map((entry) => entry.kind), ['immunityStart', 'gameStart'])
  await host({ action: 'queueCheckpoint', placeId: 'second-place' })
  const [first] = (await a.read()).feed
  assert.equal(first.kind, 'roundStart')
  assert.equal(first.round, 1)
  assert.deepEqual(first.checkpoints.map((checkpoint) => checkpoint.placeId), ['first-place', 'second-place'])
  const playerPage = render(await a.read(), 'Game', false, true)
  assert.match(playerPage, /class="feed-result feed-round"><strong>Round 1 started\.<\/strong>[\s\S]*data-place-name="first-place"[\s\S]*data-place-name="second-place"[\s\S]*data-do="nav" data-id="Checkpoints"[^>]*>View checkpoints<\/button>/)
  const moderatorPage = render(await host.read(), 'Queue')
  assert.match(moderatorPage, /class="feed-result feed-round"><strong>Round 1 started\.<\/strong>/)
  assert.doesNotMatch(moderatorPage, />View checkpoints<\/button>/)

  await host({ action: 'queueCheckpoint', placeId: 'third-place' })
  await host({ action: 'queueCheckpoint', placeId: 'fourth-place' })
  await host({ action: 'pause' })
  await host({ action: 'replace' })
  const restarted = (await a.read()).feed.filter((entry) => entry.kind === 'roundStart')
  assert.equal(restarted.length, 1)
  assert.equal(restarted[0].id, first.id)
  assert.deepEqual(restarted[0].checkpoints.map((checkpoint) => checkpoint.placeId), ['third-place', 'fourth-place'])
  await host({ action: 'queueCheckpoint', placeId: 'fifth-place' })
  await host({ action: 'queueCheckpoint', placeId: 'sixth-place' })
  await host({ action: 'endRound' })
  const feed = (await a.read()).feed
  assert.deepEqual(feed.filter((entry) => entry.kind === 'roundStart').map((entry) => entry.round), [2, 1])
  assert.deepEqual(feed[0].checkpoints.map((checkpoint) => checkpoint.placeId), ['fifth-place', 'sixth-place'])
})
test('rounds continue past the old cap while both teams survive', async () => {
  const { game, host, a, b, start, queue } = await setup()
  await start()
  for (let round = 1; round <= 8; round++) {
    const check = { action: 'check', id: game.g.checkpoints[0].id }
    for (const player of [a, b]) {
      const { receipt } = await player(check)
      await host({ action: 'reviewCheck', id: receipt, approve: true })
    }
    await queue()
    await host({ action: 'endRound' })
  }
  assert.equal(game.g.phase, 'live')
  assert.equal(game.g.round, 9)
  const { state } = await host({ action: 'pause' })
  assert.match(render(state, 'Queue'), /data-do="resume"[^>]*>Resume<\/button><button[^>]*data-do="reset"/)
})
test('upcoming round duration and optional photo prompt apply only to new rounds', async () => {
  const { game, host, a, b, start } = await setup()
  await start()
  assert.equal((await host.read()).upcomingPrompt, '')
  assert.doesNotMatch(render(await a.read(), 'Game'), /Photo prompt:/)
  const oldDeadline = game.g.deadline
  await host({ action: 'setUpcomingRound', count: 1, seconds: 120, prompt: '  Show a hat & glasses  ' })
  assert.equal(game.g.deadline, oldDeadline)
  assert.equal((await a.read()).upcomingPrompt, undefined)
  assert.equal((await a.read()).prompt, undefined)

  await host({ action: 'pause' })
  await host({ action: 'queueCheckpoint', placeId: 'replacement' })
  const replacement = await host({ action: 'replace' })
  assert.equal(game.g.deadline - replacement.state.now, 300_000)
  assert.equal((await a.read()).prompt, undefined)

  await host({ action: 'queueCheckpoint', placeId: 'second-round' })
  const cutoff = game.g.deadline
  game.tick(cutoff)
  assert.equal(game.g.round, 2)
  assert.equal(game.g.deadline - cutoff, 120_000)
  assert.match(render(await a.read(), 'Game'), /Photo prompt: Show a hat &amp; glasses<\/p>/)

  await host({ action: 'setUpcomingRound', count: 1, seconds: 120, prompt: '   ' })
  assert.equal((await a.read()).prompt, 'Show a hat & glasses')
  await host({ action: 'queueCheckpoint', placeId: 'third-round' })
  for (const player of [a, b]) {
    const { receipt } = await player({ action: 'check', id: game.g.checkpoints[0].id })
    await host({ action: 'reviewCheck', id: receipt, approve: true })
  }
  await host({ action: 'endRound' })
  assert.equal(game.g.round, 3)
  assert.equal((await a.read()).prompt, undefined)
  assert.doesNotMatch(render(await a.read(), 'Game'), /Photo prompt:/)
})
test('saved map views are discarded without changing the checkpoint queue', async () => {
  const { game, db, host, queue } = await setup()
  const view = { lat: -37.82, lng: 144.97, zoom: 22 }
  await queue()
  await host({ action: 'saveMapView', ...view }, 400)
  game.save({ ...game.g, mapView: view })

  const reloaded = new Game(db)
  assert.equal(reloaded.g.mapView, undefined)
  assert.equal((await host.read()).mapView, undefined)
  assert.deepEqual(reloaded.g.queue, game.g.queue)
})
test('immunity waits until all populated teams have confirmed their current group photos', async () => {
  const { game, host, a } = await setup()
  assert.match(render(await host.read(), 'Queue'), /<h2>Setting Up<\/h2>/)
  assert.match(render(await a.read(), 'Game'), /<h2>Setting Up<\/h2>/)
  const [first, second] = game.g.teams
  const takePhoto = async (team) => (await host({ action: 'icon', team })).receipt
  await host({ action: 'start', photos: [] }, 400)
  const firstPhoto = await takePhoto(first.id)
  await host({ action: 'start', photos: [firstPhoto] }, 400)
  const secondPhoto = await takePhoto(second.id)
  const replacement = await takePhoto(first.id)
  await host({ action: 'start', photos: [firstPhoto, secondPhoto] }, 400)
  assert.deepEqual((await a.read()).feed, [])
  const started = await host({ action: 'start', photos: [replacement, secondPhoto], immunity: 45 })
  assert.equal(game.g.phase, 'immunity')
  const player = await a.read()
  for (const [state, tab] of [[started.state, 'Queue'], [player, 'Game']]) {
    assert.deepEqual(state.feed.map(({ kind, message }) => [kind, message]), [
      ['immunityStart', 'Immunity started.'],
      ['gameStart', 'Game started.'],
    ])
    const page = render(state, tab, false, true)
    assert.match(page, /<h2>Immunity<\/h2>/)
    assert.match(page, /class="feed-result"><strong>Game started\.<\/strong>[\s\S]*class="feed-result"><strong>Immunity started\.<\/strong>/)
  }
  assert.equal(game.g.settings.immunity, 45)
  assert.equal(game.g.deadline - started.state.now, 45_000)
  await host({ action: 'pause' })
  await host({ action: 'resume' })
  assert.deepEqual((await a.read()).feed, player.feed)
})
test('only the moderator can end immunity and a round early, using normal expiry rules', async () => {
  const { game, host, a, b, queue, begin } = await setup()
  await queue()
  await begin()
  assert.match(render(await host.read(), 'Game'), /<h2>Immunity<\/h2>\s*<\/div>\s*<div class="round-status-actions"><button[^>]*data-do="pause"[^>]*>Pause<\/button><button[^>]*data-do="endRound"[^>]*>End immunity<\/button><\/div>\s*<\/div>\s*<strong id="clock"><\/strong>\s*<\/div>\s*<p class="round-phase-message">Spread out with your team\./)
  assert.doesNotMatch(render(await a.read(), 'Game'), /data-do="endRound"/)
  await a({ action: 'endRound' }, 403)
  await host({ action: 'endRound' })
  assert.equal(game.g.phase, 'live')
  assert.match(render(await host.read(), 'Checkpoints'), /<h2>Round 1<\/h2>\s*<small>2 teams left<\/small><\/div>\s*<div class="round-status-actions"><button[^>]*data-do="pause"[^>]*>Pause<\/button><button[^>]*data-do="endRound"[^>]*>End round<\/button><\/div>\s*<\/div>\s*<strong id="clock">/)
  const check = { action: 'check', id: game.g.checkpoints[0].id }
  const firstCheck = (await a(check)).receipt
  const secondCheck = (await b(check)).receipt
  await b({ action: 'eliminate', id: game.g.teams[0].id })
  await host({ action: 'endRound' })
  assert.equal(game.g.phase, 'review')
  await host({ action: 'review', id: game.g.claims[0].id, approve: false })
  assert.equal(game.g.phase, 'review')
  assert.deepEqual(game.g.teams.map((team) => team.misses), [0, 0])
  assert.match(render(await host.read(), 'Queue'), /data-do="approveCheck"/)
  await host({ action: 'reviewCheck', id: firstCheck, approve: true })
  assert.equal(game.g.phase, 'review')
  await host({ action: 'reviewCheck', id: secondCheck, approve: false })
  assert.equal(game.g.phase, 'waiting')
  assert.deepEqual(game.g.teams.map(t => t.misses), [0, 1])
  await host({ action: 'endRound' }, 400)
})
test('skipping a live or paused round leaves checkpoint misses unchanged', async () => {
  const { game, host, a, b, queue, start } = await setup()
  await start()
  assert.doesNotMatch(render(await host.read(), 'Queue'), /data-do="skipRound"/)
  assert.doesNotMatch(render(await a.read(), 'Game'), /data-do="skipRound"/)
  await a({ action: 'skipRound' }, 403)
  await a({ action: 'eliminate', id: game.g.teams[1].id })
  await queue()
  await host({ action: 'skipRound' })
  assert.equal(game.g.phase, 'review')
  await host({ action: 'review', id: game.g.claims[0].id, approve: false })
  assert.equal(game.g.round, 2)
  assert.deepEqual(game.g.teams.map((team) => team.misses), [0, 0])

  const { receipt } = await a({ action: 'check', id: game.g.checkpoints[0].id })
  await host({ action: 'reviewCheck', id: receipt, approve: true })
  await queue()
  await host({ action: 'endRound' })
  assert.deepEqual(game.g.teams.map((team) => team.misses), [0, 1])

  await host({ action: 'pause' })
  assert.doesNotMatch(render(await host.read(), 'Queue'), /data-do="skipRound"/)
  await host({ action: 'skipRound' })
  assert.equal(game.g.phase, 'waiting')
  assert.deepEqual(game.g.teams.map((team) => team.misses), [0, 1])
  const resumed = await queue()
  assert.equal(resumed.state.round, 4)
  assert.equal(resumed.state.phase, 'live')
})
test('a single team can start with empty teams and unassigned players', async () => {
  const { game, host, a, b, client, start } = await setup()
  const [team, empty] = game.g.teams
  team.size = 1 // Capacity saved by an older version is ignored.
  await b({ action: 'team', team: team.id })
  const spectator = client()
  const { state } = await spectator({ action: 'join', name: 'Spectator' })
  const lobby = await host.read()
  for (const tab of ['Queue', 'Game']) {
    assert.match(render(lobby, tab), /<form id="start-game"[^>]*>[\s\S]*Immunity \(seconds\)[\s\S]*Free misses per team<input[^>]*name="freeMisses"[^>]*value="1"[\s\S]*>Start game<\/button>[\s\S]*data-do="upcomingRoundSettings"/)
  }
  await start()

  assert.ok(game.g.teams.some((t) => t.id === empty.id))
  assert.ok(!render(await host.read(), 'Game').includes(empty.name))
  const spectatorState = await spectator.read()
  for (const tab of ['Game', 'Checkpoints']) {
    const page = render(spectatorState, tab)
    assert.match(page, /aria-label="Team status"[\s\S]*You’re not on a team[\s\S]*spectating this match[\s\S]*View teams →/)
    assert.doesNotMatch(page, /aria-label="Round status"|Choose a team →/)
  }
  await spectator({ action: 'check', id: game.g.checkpoints[0].id }, 409)
  await a({ action: 'eliminate', id: state.me }, 400)
})
test('moderator queue combines check-ins and eliminations, and history shows resolved photos', async () => {
  const { game, host, a, b, start } = await setup()
  await start()
  await a({ action: 'check', id: game.g.checkpoints[0].id })
  await b({ action: 'eliminate', id: game.g.teams[0].id })
  const [elimination] = game.g.claims
  const [check] = game.g.checks

  const modState = await host.read()
  assert.doesNotMatch(render(modState, 'Game'), /<h2>Game (details|notices)<\/h2>/)
  for (const tab of ['Queue', 'Game', 'Checkpoints', 'History']) {
    const page = render(modState, tab)
    assert.match(page, /aria-label="Round status"[\s\S]*<nav>/)
    assert.equal(page.match(/id="clock"/g)?.length, 1)
  }
  const playerState = await a.read()
  const playerPage = render(playerState, 'Game')
  assert.match(withoutNameFormatting(playerPage), /<aside class="round-status check-in-needed"[\s\S]*id="clock"[\s\S]*Your team \(Team 1\) is still alive\. Team check-in received[^<]*<\/p>/)
  assert.match(playerPage, new RegExp(`Your team \\(<img class="team-icon" src="/api/image/${game.g.teams[0].icon}"[^>]*><strong class="team-name">Team 1</strong>`))
  assert.match(teams(playerState), /<div class="team-heading"><h3><strong class="team-name">Team 1<\/strong><\/h3><small>0 eliminations, 1 miss left<\/small><\/div>\s*<div class="members"><span><span class="player-name">Sam<\/span> \(you\)/)
  assert.equal(playerPage.match(/id="clock"/g)?.length, 1)
  assert.doesNotMatch(playerPage, /Game details|data-do="pause"|class="round-readiness"/)
  const queue = render(modState, 'Queue')
  assert.match(queue, /<nav><button[^>]+data-id="Queue"/)
  assert.match(queue, new RegExp(`<span class="player-name">Mo</span> requested elimination of <img class="team-icon" src="/api/image/${game.g.teams[0].icon}"[^>]*><strong class="team-name">Team 1</strong>`))
  assert.ok(queue.indexOf(check.photo) >= 0 && queue.indexOf(check.photo) < queue.indexOf(elimination.photo))
  assert.match(queue, /data-do="approve"/)

  const { state } = await host({ action: 'review', id: elimination.id, approve: false })
  const remaining = render(state, 'Queue')
  assert.ok(!remaining.includes(elimination.photo))
  assert.ok(remaining.includes(check.photo))
  assert.match(remaining, /Queue \(1\)/)
  assert.match(render(state, 'History'), /Event history[\s\S]*Rejected elimination: <img class="team-icon"[^>]*><strong class="team-name">Team 2<\/strong> <span class="player-name">Mo<\/span> → <img class="team-icon"[^>]*><strong class="team-name">Team 1<\/strong>/)
  assert.equal((await a.read()).photos, undefined)
})
test('check-in review updates the whole team and a denied photo can be replaced', async () => {
  const { game, client, host, a, b, start, queue } = await setup()
  const teammate = client()
  await teammate({ action: 'join', name: 'Lee' })
  await teammate({ action: 'team', team: game.g.teams[0].id })
  await start()
  assert.match(render(await teammate.read(), 'Game'), /class="round-status check-in-needed"/)
  assert.match(withoutNameFormatting(render(await teammate.read(), 'Game')), /Your team \(Team 1\) is still alive and needs to check in before the time runs out\. You have one free miss\./)
  assert.doesNotMatch(render(await host.read(), 'Queue'), /check-in-needed/)

  const check = { action: 'check', id: game.g.checkpoints[0].id }
  const { receipt } = await a(check)
  const review = { action: 'reviewCheck', id: receipt }
  assert.match(render(await host.read(), 'Queue'), /data-do="approveCheck"[\s\S]*data-do="denyCheck"/)
  assert.match(render(await teammate.read(), 'Game'), /Awaiting moderator review/)
  assert.match(render(await teammate.read(), 'Game'), /class="round-status check-in-needed"/)
  assert.doesNotMatch(render(await teammate.read(), 'Game'), /needs to check in before the time runs out/)
  await a({ ...review, approve: true }, 403)
  const denied = await host({ ...review, approve: false })
  assert.ok(!render(denied.state, 'Queue').includes(receipt))
  assert.match(withoutNameFormatting(render(denied.state, 'History')), /Event history[\s\S]*Team 1 check-in denied/)
  const deniedPage = render(await teammate.read(), 'Game')
  assert.match(deniedPage, /class="player-round-team" role="status">[\s\S]*last check-in photo was <span class="warn">denied<\/span>\. Take a new photo/)
  assert.match(deniedPage, /class="round-status check-in-needed"/)
  assert.equal((await teammate.read()).checked, undefined)
  assert.equal((await b.read()).invalid, false)

  const replacement = (await teammate(check)).receipt
  assert.notEqual(replacement, receipt)
  await host({ ...review, approve: true }, 409)
  const approved = await host({ ...review, id: replacement, approve: true })
  const approvedQueue = render(approved.state, 'Queue')
  assert.match(approvedQueue, /<section class="event-feed">/)
  assert.ok(approvedQueue.includes(replacement))
  assert.doesNotMatch(approvedQueue, /data-do="(?:approveCheck|denyCheck)"/)
  await host({ ...review, id: replacement, approve: false }, 409)
  assert.match(render(await a.read(), 'Game'), /Check-in <span class="check-in-approved">approved<\/span>\. Your team is safe from a checkpoint miss until the next round\./)
  assert.doesNotMatch(render(await a.read(), 'Game'), /check-in-needed/)
  assert.equal((await a.read()).invalid, false)
  const state = await host.read()
  assert.doesNotMatch(render(state, 'Queue'), /data-do="(?:approveCheck|denyCheck)"/)
  assert.match(withoutNameFormatting(render(state, 'History')), /Event history[\s\S]*Team 1 checked in[\s\S]*Team 1 check-in denied/)

  const otherReceipt = (await b(check)).receipt
  assert.equal(game.g.deadline, state.deadline)
  const otherTeam = await host({ ...review, id: otherReceipt, approve: true })
  assert.equal(otherTeam.state.allCheckedInSeconds, 30)
  assert.equal(otherTeam.state.deadline - otherTeam.state.now, 30_000)
  const history = render(otherTeam.state, 'History')
  assert.match(withoutNameFormatting(history), /Event history[\s\S]*Team 2 checked in/)
  assert.match(history, new RegExp('data-id="' + otherReceipt + '"'))

  await queue()
  game.tick(otherTeam.state.deadline)
  assert.equal(game.g.teams[0].misses, 0)
  assert.equal(game.g.round, 2)
  assert.equal((await a.read()).checkApproved, false)
})
test('the all-team check-in cap is saved per round and can be disabled', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { game, db, host, a, b, start, queue } = await setup()
  const settings = { action: 'setUpcomingRound', count: 1, seconds: 120 }
  await host({ ...settings, allCheckedInSeconds: -1 }, 400)
  await host({ ...settings, allCheckedInSeconds: 12 })
  await start()
  t.mock.timers.setTime(game.g.deadline - 120_000)
  const { state: updated } = await host({ ...settings, allCheckedInSeconds: 0 })
  assert.equal(updated.allCheckedInSeconds, 0)
  assert.equal(new Game(db).g.roundAllCheckedInSeconds, 12)
  assert.equal(new Game(db).g.allCheckedInSeconds, 0)

  const check = { action: 'check', id: game.g.checkpoints[0].id }
  const one = await a(check)
  const two = await b(check)
  await host({ action: 'reviewCheck', id: one.receipt, approve: true })
  await host({ action: 'pause' })
  const { state: paused } = await host({ action: 'reviewCheck', id: two.receipt, approve: true })
  assert.equal(paused.phase, 'paused')
  assert.equal(paused.deadline, null)
  assert.equal(paused.remaining, 12_000)
  t.mock.timers.tick(5000)
  await queue()
  const { state: resumed } = await host({ action: 'resume' })
  assert.equal(resumed.deadline - resumed.now, 12_000)
  t.mock.timers.setTime(resumed.deadline)
  const next = await host.read()
  assert.equal(next.round, 2)
  assert.equal(next.deadline - next.now, 120_000)
  for (const player of [a, b]) {
    const { receipt } = await player({ ...check, id: next.checkpoints[0].id })
    await host({ action: 'reviewCheck', id: receipt, approve: true })
  }
  assert.equal(game.g.deadline, next.deadline)
})
test('a last-second check-in never adds time, even when reviewed after cutoff', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { game, host, a, b, start, queue } = await setup()
  await start()
  t.mock.timers.setTime(game.g.deadline - 300_000)
  for (const beforeCutoff of [true, false]) {
    await queue()
    const { deadline, round } = game.g
    const check = { action: 'check', id: game.g.checkpoints[0].id }
    const first = await a(check)
    await host({ action: 'reviewCheck', id: first.receipt, approve: true })
    t.mock.timers.setTime(deadline - 1000)
    const last = await b(check)
    assert.equal(last.state.deadline, deadline)
    if (beforeCutoff) {
      const { state } = await host({ action: 'reviewCheck', id: last.receipt, approve: true })
      assert.equal(state.deadline - state.now, 1000)
    }
    t.mock.timers.tick(1000)
    if (!beforeCutoff) {
      assert.equal((await host.read()).phase, 'review')
      await host({ action: 'reviewCheck', id: last.receipt, approve: true })
    }
    const next = await host.read()
    assert.equal(next.round, round + 1)
    assert.equal(next.deadline - next.now, 300_000)
    assert.deepEqual(next.teams.map((team) => team.misses), [0, 0])
  }
})
test('participants can sign out without leaving their team or changing the match', async () => {
  const { game, a, host, start } = await setup()
  await start()
  const mod = game.g.sessions.find((s) => s.mod)
  const player = game.g.players[0]
  const playerSession = game.g.sessions.find((s) => s.player === player.id)

  assert.equal((await a({ action: 'signOut' })).state.me, undefined)
  assert.equal((await host({ action: 'signOut', revision: -1 })).state.mod, undefined)
  assert.equal((await host({ action: 'signOut' })).state.mod, undefined)
  assert.deepEqual(game.g.players[0], player)
  assert.equal(game.g.phase, 'live')
  assert.ok(!game.g.sessions.some((s) => s.id === mod.id || s.id === playerSession.id))
})
test('pause, unsafe restart, check-in receipts and a second miss', async () => {
  const { game, host, a, b, start, queue } = await setup()
  await start()
  const old = game.g.turn
  const originalCheckpoint = game.g.checkpoints[0].id
  assert.doesNotMatch(render(await a.read(), 'Game'), /data-do="pause"/)
  await a({ action: 'pause', reason: 'Crossing closed' }, 403)
  assert.equal(game.g.phase, 'live')
  await host({ action: 'pause', reason: 'Crossing closed' })
  await a({ action: 'check', id: game.g.checkpoints[0].id }, 409)
  await queue()
  await host({ action: 'replace' })
  assert.equal(game.g.round, 1)
  assert.notEqual(old, game.g.turn)
  assert.notEqual(game.g.checkpoints[0].id, originalCheckpoint)
  assert.deepEqual(game.g.queue, [])
  const check = { action: 'check', id: game.g.checkpoints[0].id, request: uid() }
  await a({ ...check, turn: old }, 409)
  const receipt = (await a(check)).receipt
  await host({ action: 'flag', id: receipt })
  assert.equal((await a.read()).invalid, true)
  const accepted = { ...check, request: uid() }
  const next = (await a(accepted)).receipt
  assert.equal((await a({ ...check, request: uid() })).receipt, next)
  await host({ action: 'reviewCheck', id: next, approve: true })
  const deadline = game.g.deadline
  game.tick(deadline)
  game.tick(deadline + 999999)
  assert.equal(game.g.phase, 'waiting')
  assert.deepEqual(game.g.checkpoints, [])
  assert.equal((await host.read()).checks.at(-1).checkpointName, 'Checkpoint 1')
  assert.deepEqual(
    game.g.teams.map((t) => t.misses),
    [0, 1]
  )
  assert.match(teams(await b.read()), /Team 2<\/strong><\/h3><small>0 eliminations, 0 misses left<\/small>/)
  assert.equal((await a(accepted)).receipt, next)
  await a({ ...check, request: uid() }, 409)
  const resumed = await queue()
  assert.equal(resumed.state.phase, 'live')
  assert.equal(resumed.state.deadline - resumed.state.now, 300_000)
  assert.equal(game.g.round, 2)
  game.tick(game.g.deadline)
  assert.equal(game.g.phase, 'finished')
  assert.deepEqual(game.g.result.winners, [game.g.teams[0].id])
  assert.match(withoutNameFormatting(render(await a.read(), 'Game')), /class="round-status player-won"[\s\S]*You win![\s\S]*Your team \(Team 1\) won\./)
  assert.doesNotMatch(render(await b.read(), 'Game'), /You win!/)
  for (const viewer of [host, a, b]) {
    const page = render(await viewer.read(), 'Game')
    assert.match(page, /<aside class="round-status[^"]*"[\s\S]*<h3 class="name-line"><button[^>]*class="avatar"[\s\S]*?<\/button><strong class="team-name">Team 1<\/strong> wins<\/h3><p>Last team standing<\/p>[\s\S]*<\/aside>/)
    assert.match(page, /data-do="viewTeams"[\s\S]*<span>1 team left<\/span>/)
    assert.doesNotMatch(page, /<div class="members">/)
  }
  assert.match(render(await host.read(), 'Queue'), /Rematch or reset[\s\S]*<\/aside>/)
  assert.match(withoutNameFormatting(render(await host.read(), 'History')), /Event history[\s\S]*Team 2 is out after 2 misses/)
})
test('the moderator can set free misses per team, including zero', async () => {
  const { game, db, host, a, b, queue, start } = await setup()
  await a({ action: 'start', freeMisses: 2 }, 403)
  await start({ freeMisses: 2 })
  assert.equal(new Game(db).g.settings.freeMisses, 2)
  assert.match(render(await b.read(), 'Game'), /You have 2 free misses left\./)
  for (let misses = 1; misses <= 3; misses++) {
    const { receipt } = await a({ action: 'check', id: game.g.checkpoints[0].id })
    await host({ action: 'reviewCheck', id: receipt, approve: true })
    if (misses < 3) await queue()
    game.tick(game.g.deadline)
    assert.equal(game.g.teams[1].misses, misses)
    assert.equal(game.g.phase, misses < 3 ? 'live' : 'finished')
    assert.match(teams(await b.read()), new RegExp(`\\b${Math.max(0, 2 - misses)} ${misses === 1 ? 'miss' : 'misses'} left`))
  }
  assert.deepEqual(game.g.result.winners, [game.g.teams[0].id])
  const { state: restored } = await host({ action: 'restoreTeam', id: game.g.teams[1].id })
  assert.equal(restored.teams[1].misses, 2)
  await host({ action: 'reset', keep: true })
  assert.equal(game.g.settings.freeMisses, 2)
  await host({ action: 'start', photos: game.g.teams.map((team) => team.icon), freeMisses: -1 }, 400)
  await start({ freeMisses: 0 })
  assert.match(render(await b.read(), 'Game'), /You have no free misses left\./)
  const { receipt } = await a({ action: 'check', id: game.g.checkpoints[0].id })
  await host({ action: 'reviewCheck', id: receipt, approve: true })
  game.tick(game.g.deadline)
  assert.equal(game.g.teams[1].misses, 1)
  assert.equal(game.g.phase, 'finished')
})
test('at cutoff the first approved elimination denies the opposing team’s pending submissions', async () => {
  const { game, db, client, host, a, b, start } = await setup()
  const [one, two] = game.g.teams
  const teammate = client()
  await teammate({ action: 'join', name: 'Lee' })
  await teammate({ action: 'team', team: two.id })
  await start()
  assert.deepEqual(opposingTeams(await a.read()).map((team) => team.id), [two.id])
  await a({ action: 'eliminate', id: one.id }, 400)
  const upload = { id: two.id, request: uid() }
  const { receipt } = await a({ action: 'eliminate', ...upload })
  assert.equal((await a({ action: 'tag', ...upload })).receipt, receipt)
  const secondSubmission = await a({ action: 'eliminate', id: two.id })
  assert.notEqual(secondSubmission.receipt, receipt)
  await b({ action: 'eliminate', id: one.id })
  await teammate({ action: 'eliminate', id: one.id })
  const checkpoint = game.g.checkpoints[0].id
  const { receipt: winningCheck } = await a({ action: 'check', id: checkpoint })
  const { receipt: losingCheck } = await b({ action: 'check', id: checkpoint })
  await host({ action: 'reviewCheck', id: winningCheck, approve: true })
  await b.read('image/' + receipt, 403)
  assert.deepEqual(await host.read('image/' + receipt), sample)
  game.tick(game.g.deadline)
  assert.equal(game.g.phase, 'review')
  const [x, duplicate, y, z] = game.g.claims
  await host({ action: 'review', id: y.id, approve: true }, 409)
  const { state } = await host({ action: 'review', id: x.id, approve: true })
  assert.equal(state.claims.find((claim) => claim.id === duplicate.id).status, 'duplicate')
  for (const claim of [y, z]) {
    const rejected = state.claims.find((item) => item.id === claim.id)
    assert.equal(rejected.status, 'rejected')
    assert.equal(rejected.reason, 'team eliminated')
  }
  assert.equal(state.checks.find((check) => check.photo === losingCheck).invalid, true)
  assert.equal(state.checks.find((check) => check.photo === winningCheck).approved, true)
  const eliminatedState = await b.read()
  const eliminated = render(eliminatedState, 'Game')
  const eliminatedRoster = teams(eliminatedState)
  assert.match(eliminatedRoster, /<article class="mine team-out">[\s\S]*?<strong class="team-name">Team 2<\/strong>/)
  const [sourceTeam, targetTeam] = state.teams
  assert.match(eliminated, new RegExp(`feed-card-message"><img class="team-icon" src="/api/image/${sourceTeam.icon}"[^>]*><strong class="team-name">Team 1</strong> <span class="player-name">Sam</span> eliminated <img class="team-icon" src="/api/image/${targetTeam.icon}"[^>]*><strong class="team-name">Team 2</strong>`))
  assert.match(eliminatedRoster, /Team 1<\/strong><\/h3><small>1 elimination, 1 miss left<\/small>/)
  assert.match(eliminated, /class="round-status player-eliminated"[\s\S]*You’re eliminated[\s\S]*Eliminated by <span class="player-name">Sam<\/span> \(<img class="team-icon"[^>]*><strong class="team-name">Team 1<\/strong>\)/)
  assert.match(eliminated, /data-do="viewTeams"[\s\S]*<span>1 team left<\/span>/)
  const teammateState = await teammate.read()
  assert.match(render(teammateState, 'Game'), /class="round-status player-eliminated"/)
  assert.ok(teammateState.events.find((entry) => entry.photo === x.photo).victims.includes(teammateState.me))
  assert.deepEqual(opposingTeams(await a.read()), [])
  const queuePage = render(state, 'Queue')
  assert.match(queuePage, /<section class="event-feed">/)
  assert.doesNotMatch(queuePage, /data-do="(?:approve|approveCheck)"/)
  for (const photo of [y.photo, z.photo, losingCheck]) assert.ok(!queuePage.includes(photo))
  const history = withoutNameFormatting(render(state, 'History'))
  assert.match(history, /Team 1 Sam eliminated Team 2/)
  assert.match(history, /Rejected elimination: Team 2 Mo → Team 1 \(team eliminated\)/)
  assert.match(history, /Team 2 check-in denied \(team eliminated\)/)
  assert.deepEqual(await b.read('image/' + receipt), sample)
  await a.read('image/' + y.photo, 403)
  assert.equal(game.g.phase, 'finished')
  assert.deepEqual(game.g.result.winners, [one.id])
  const afterMatch = await b({ action: 'sendChat', message: 'Good game' })
  const goodGame = afterMatch.state.feed.find((entry) => entry.kind === 'chat')
  assert.equal(goodGame.message, 'Good game')
  const pinned = await host({ action: 'pinChat', id: goodGame.id })
  assert.equal(pinned.state.pinnedMessage.message, 'Good game')
  assert.deepEqual(
    game.g.teams.map((t) => t.misses),
    [0, 0]
  )

  const saved = structuredClone(game.g)
  saved.feedMode = 'tags'
  for (const team of saved.teams) {
    team.tags = team.eliminations
    delete team.eliminations
  }
  const oldPhoto = saved.photos.find((photo) => photo.id === receipt)
  oldPhoto.kind = 'tags'
  saved.archives[0].photos = [{ ...oldPhoto }]
  const legacyTag = saved.events.find((event) => event.photo === receipt)
  const prefixLength = 'Team 1 '.length
  legacyTag.message = 'Sam tagged Team 2.'
  legacyTag.mentions = legacyTag.mentions.slice(1).map((name) => ({ ...name, at: name.at - prefixLength }))
  legacyTag.mentions[1].at = 'Sam tagged '.length
  saved.players.find((player) => player.name === 'Mo').out = 'Tagged by Sam'
  const archivedTag = saved.archives[0].events.find((event) => event.photo === receipt)
  archivedTag.message = 'Team 1 Sam tagged Team 2.'
  archivedTag.mentions[2].at = 'Team 1 Sam tagged '.length
  const archivedRejected = saved.archives[0].events.find((event) => event.photo === y.photo)
  archivedRejected.message = archivedRejected.message.replace('Rejected elimination: ', 'Rejected tag: ')
  for (const mention of archivedRejected.mentions) mention.at -= 'elimination'.length - 'tag'.length
  delete saved.claims[0].team
  db.run('UPDATE state SET data=? WHERE id=1', JSON.stringify(saved))
  for (let i = 0; i < 2; i++) {
    const reopened = new Game(db).g
    const event = reopened.events.find((entry) => entry.photo === receipt)
    const archive = reopened.archives[0].events
    assert.equal(reopened.feedMode, 'eliminations')
    assert.deepEqual(reopened.teams.map((team) => team.eliminations), [1, 0])
    assert.ok(reopened.teams.every((team) => !Object.hasOwn(team, 'tags')))
    assert.equal(reopened.photos.find((photo) => photo.id === receipt).kind, 'eliminations')
    assert.equal(reopened.archives[0].photos[0].kind, 'eliminations')
    assert.deepEqual(db.get('SELECT bytes FROM images WHERE id=?', receipt).bytes, sample)
    assert.equal(event.message, 'Team 1 Sam eliminated Team 2.')
    assert.deepEqual(event.mentions.map(({ icon }) => icon), [sourceTeam.icon, undefined, targetTeam.icon])
    assert.equal(reopened.players.find((player) => player.name === 'Mo').out, 'Eliminated by Sam')
    assert.deepEqual(archive.find((entry) => entry.photo === receipt).mentions, event.mentions)
    const rejected = archive.find((entry) => entry.photo === y.photo)
    assert.match(rejected.message, /^Rejected elimination: Team 2 Mo → Team 1/)
    assert.equal(rejected.mentions[0].at, 'Rejected elimination: '.length)
  }
})
test('elimination leaves surviving teams’ submissions in queue order during live play', async () => {
  const { game, db, client, host, a, b, start } = await setup()
  const { state } = await host({ action: 'saveTeam', name: 'Team 3' })
  const [one, two, three] = state.teams
  const c = client()
  await c({ action: 'join', name: 'Lee' })
  await c({ action: 'team', team: three.id })
  await start()
  await a({ action: 'eliminate', id: two.id })
  await b({ action: 'eliminate', id: three.id })
  await c({ action: 'eliminate', id: one.id })
  const checkpoint = game.g.checkpoints[0].id
  const { receipt: deniedCheck } = await b({ action: 'check', id: checkpoint })
  const { receipt: pendingCheck } = await c({ action: 'check', id: checkpoint })
  const [first, deniedClaim, pendingClaim] = game.g.claims

  const after = (await host({ action: 'review', id: first.id, approve: true })).state
  assert.equal(after.phase, 'live')
  assert.deepEqual(after.claims.map((claim) => claim.status), ['approved', 'rejected', 'pending'])
  const playerPage = render(await a.read(), 'Game')
  const remainingIcons = playerPage.match(/class="teams-left-icons"[^>]*>(.*?)<\/span>/)[1]
  assert.ok(remainingIcons.includes(`/api/image/${after.teams[0].icon}`))
  assert.ok(!remainingIcons.includes(`/api/image/${after.teams[1].icon}`))
  assert.ok(remainingIcons.includes(`/api/image/${after.teams[2].icon}`))
  const queue = render(after, 'Queue').split('<h1>Queue</h1>')[1]
  assert.ok(queue.includes(pendingClaim.photo) && queue.includes(pendingCheck))
  assert.ok(!queue.includes(deniedClaim.photo) && !queue.includes(deniedCheck))
  await host({ action: 'review', id: deniedClaim.id, approve: true }, 409)
  await host({ action: 'reviewCheck', id: deniedCheck, approve: true }, 409)
  await b({ action: 'eliminate', id: three.id }, 409)
  const saved = structuredClone(game.g)
  await host({ action: 'reviewCheck', id: pendingCheck, approve: true })
  await host({ action: 'review', id: pendingClaim.id, approve: true })
  assert.deepEqual(game.g.result.winners, [three.id])

  // A saved game from before this rule may still have the eliminated team's items pending.
  const oldClaim = saved.claims.find((claim) => claim.id === deniedClaim.id)
  oldClaim.status = 'pending'
  delete oldClaim.reason
  delete oldClaim.reviewedAt
  const oldCheck = saved.checks.find((check) => check.photo === deniedCheck)
  oldCheck.invalid = false
  delete oldCheck.reason
  delete oldCheck.deniedAt
  db.run('UPDATE state SET data=? WHERE id=1', JSON.stringify(saved))
  const reopened = new Game(db).g
  assert.deepEqual(reopened.claims.map((claim) => claim.status), ['approved', 'rejected', 'pending'])
  assert.equal(reopened.checks.find((check) => check.photo === deniedCheck).invalid, true)
})
test('the empty moderator queue shows the Feed while paused and waiting for checkpoints', async () => {
  const { game, host, a, start } = await setup()
  await start()
  await a({ action: 'sendChat', message: 'Waiting at the entrance' })
  const { receipt } = await a({ action: 'check', id: game.g.checkpoints[0].id })
  const { state: paused } = await host({ action: 'pause' })
  assert.match(render(paused, 'Queue'), /data-id="Queue"[^>]*><span>Feed<\/span><span>Queue \(1\)<\/span><\/button>[\s\S]*data-do="approveCheck"/)
  assert.match(render(paused, 'Queue'), /data-do="viewTeams"/)
  assert.doesNotMatch(render(paused, 'Queue'), /game-feed-header|Queue is empty|id="feed-chat"|data-do="filterChat"/)
  const { state: reviewed } = await host({ action: 'reviewCheck', id: receipt, approve: true })
  const pausedFeed = render(reviewed, 'Queue')
  assert.match(pausedFeed, /<strong id="clock"><\/strong>\s*<\/div>\s*<p class="round-phase-message">Stopped<\/p>/)
  assert.match(pausedFeed, /<div class="game-feed-header"><aside[\s\S]*data-do="resume"[\s\S]*<\/aside><div class="game-header-tools"><button[^>]*data-do="viewTeams"[^>]*>[\s\S]*<button[^>]*data-do="filterChat"[^>]*>Hide chat<\/button><\/div><\/div>\s*<section class="event-feed">[\s\S]*Waiting at the entrance/)
  assert.doesNotMatch(pausedFeed, /<h2>Feed<\/h2>/)
  assert.match(pausedFeed, /<p class="queue-empty">Queue is empty<\/p><form id="feed-chat"/)
  assert.match(pausedFeed, /data-id="Queue"[^>]*><span>Feed<\/span><span>Queue<\/span><\/button>/)
  assert.doesNotMatch(render(reviewed, 'Game'), /Queue is empty/)
  await host({ action: 'resume' })
  const { state: waiting } = await host({ action: 'endRound' })
  assert.equal(waiting.phase, 'waiting')
  const waitingFeed = render(waiting, 'Queue')
  assert.match(waitingFeed, /<div class="game-feed-header"><aside[\s\S]*No checkpoints queued for the next round\.[\s\S]*<section class="event-feed">/)
  assert.match(waitingFeed, /<h2>Round 2<\/h2>\s*<\/div>\s*<\/div>\s*<\/div>\s*<p class="round-phase-message">Waiting for the next checkpoints\./)
})
test('moderators can eliminate and restore a team while preserving other teams’ submissions', async () => {
  const { game, host, a, b, client, start } = await setup()
  const third = client()
  const { state } = await host({ action: 'saveTeam', name: 'Team 3' })
  const [one, two, three] = state.teams
  const action = { action: 'eliminateTeam', id: two.id }
  const restore = { action: 'restoreTeam', id: two.id }
  await host(action, 409)
  await third({ action: 'join', name: 'Lee' })
  await third({ action: 'team', team: three.id })
  await start()
  assert.match(teams(await host.read()), /data-do="eliminateTeam"/)
  assert.doesNotMatch(teams(await a.read()), /data-do="(?:eliminateTeam|restoreTeam)"/)
  await a(action, 403)
  const check = { action: 'check', id: game.g.checkpoints[0].id }
  const { receipt } = await b(check)
  await b({ action: 'eliminate', id: one.id })
  await a({ action: 'eliminate', id: two.id })
  await third({ action: 'eliminate', id: one.id })
  const deadline = game.g.deadline
  const removed = await host(action)
  assert.equal(removed.state.deadline, deadline)
  assert.equal(game.g.phase, 'live')
  assert.equal(game.g.checks[0].invalid, true)
  assert.deepEqual(game.g.claims.map(({ status }) => status), ['rejected', 'duplicate', 'pending'])
  assert.match(teams(removed.state), /data-do="restoreTeam"[^>]*>Un-eliminate<\/button>/)
  assert.match(render(await b.read(), 'Game'), /The moderator eliminated your team/)
  await b(check, 409)
  await host(action, 409)
  await a(restore, 403)
  const restored = await host(restore)
  assert.equal(game.g.players.find((player) => player.team === two.id).out, null)
  assert.equal(restored.state.deadline, deadline)
  assert.deepEqual(game.g.claims.map(({ status }) => status), ['rejected', 'duplicate', 'pending'])
  const replacement = await b(check)
  assert.notEqual(replacement.receipt, receipt)
  assert.match(withoutNameFormatting(render(await a.read(), 'Game')), /Moderator eliminated Team 2[\s\S]*Moderator restored Team 2/)
  await host(restore, 409)
})
test('un-eliminating a team can reopen the round after the last team is removed', async () => {
  const { game, host, b, start } = await setup()
  await start()
  const removed = game.g.teams[1].id
  const { turn, checkpoints, deadline } = game.g
  const finished = await host({ action: 'eliminateTeam', id: removed })
  assert.equal(finished.state.phase, 'finished')
  assert.deepEqual(finished.state.result.winners, [game.g.teams[0].id])
  assert.match(teams(finished.state), /data-do="restoreTeam"/)
  const restored = await host({ action: 'restoreTeam', id: removed })
  assert.equal(restored.state.phase, 'live')
  assert.equal(restored.state.result, null)
  assert.equal(restored.state.turn, turn)
  assert.deepEqual(restored.state.checkpoints, checkpoints)
  assert.equal(restored.state.deadline - restored.state.now, deadline - finished.state.now)
  assert.ok(!restored.state.history.some((match) => match.finished))
  assert.ok(restored.state.feed.every((entry) => entry.kind !== 'gameResult'))
  assert.equal((await b.read()).players.find((player) => player.team === removed).out, null)
})
test('moderators can pin, replace, and unpin a chat message in the feed', async () => {
  const { game, db, host, a } = await setup()
  const { state: sent } = await a({ action: 'sendChat', message: 'Meet at the park <north entrance>' })
  const [message] = sent.feed
  const { state: second } = await host({ action: 'sendChat', message: 'Sounds good' })
  const replacement = second.feed.find((entry) => entry.message === 'Sounds good')
  await a({ action: 'pinChat', id: message.id }, 403)
  await host({ action: 'pinChat', id: uid() }, 409)
  assert.match(render(second, 'Queue'), /Sounds good<\/div>\s*<button[^>]*data-do="pinChat"[^>]*aria-label="Pin message"[^>]*><svg/)
  await host({ action: 'setFeedMode', mode: 'off' })
  const { state } = await host({ action: 'pinChat', id: message.id })
  assert.deepEqual(state.pinnedMessage, message)
  assert.match(render(state, 'Game'), /class="chat-message pinned-message"[\s\S]*data-do="unpinChat"/)
  const player = render(await a.read(), 'Game')
  assert.match(player, /<aside[^>]*aria-label="Round status"[\s\S]*class="chat-message pinned-message own-chat-message"[\s\S]*class="chat-bubble">[\s\S]*Meet at the park &lt;north entrance&gt;[\s\S]*<\/aside>/)
  assert.match(player, /<ol[^>]*aria-label="Feed"[^>]*><li class="chat-message pinned-message own-chat-message">[\s\S]*Meet at the park &lt;north entrance&gt;[\s\S]*Sounds good/)
  assert.doesNotMatch(player, />Pinned message</)
  assert.equal(player.match(/Meet at the park/g)?.length, 2)
  assert.doesNotMatch(player, /data-do="(?:pinChat|unpinChat)"/)
  assert.match(player, /data-do="filterChat"[^>]*>Hide chat<\/button>/)
  const filtered = render(await a.read(), 'Game', false, true)
  assert.match(filtered, /data-do="filterChat"[^>]*>Show chat<\/button>/)
  assert.match(filtered, /class="chat-message pinned-message own-chat-message"[\s\S]*Meet at the park &lt;north entrance&gt;/)
  assert.equal(filtered.match(/Meet at the park/g)?.length, 1)
  assert.doesNotMatch(filtered, /Sounds good|aria-label="Feed"/)
  assert.match(render(await a.read(), 'Checkpoints'), /aria-label="Round status"[\s\S]*class="chat-message pinned-message own-chat-message"/)
  const { state: repinned } = await host({ action: 'pinChat', id: replacement.id })
  assert.equal(repinned.pinnedMessage.id, replacement.id)
  const moderator = render(repinned, 'Queue')
  assert.match(moderator, /<li class="chat-message">[\s\S]*Meet at the park[\s\S]*<li class="chat-message pinned-message">[\s\S]*Sounds good<\/div>\s*<button[^>]*data-do="unpinChat"[^>]*aria-label="Unpin message"[^>]*><svg/)
  assert.doesNotMatch(moderator, /own-chat-message/)
  assert.equal((await host({ action: 'pinChat', id: null })).state.pinnedMessage, null)
  assert.match(render(await a.read(), 'Game'), /class="chat-bubble"[\s\S]*Sounds good/)
  await host({ action: 'pinChat', id: message.id })
  await host({ action: 'reset', keep: true })
  assert.equal((await a.read()).pinnedMessage, null)

  const saved = structuredClone(game.g)
  delete saved.pinnedMessage
  saved.statusMessage = 'Legacy moderator announcement'
  db.run('UPDATE state SET data=? WHERE id=1', JSON.stringify(saved))
  const updated = new Game(db).g
  assert.equal(updated.statusMessage, undefined)
  assert.equal(updated.pinnedMessage.message, 'Legacy moderator announcement')
  assert.equal(updated.chat.filter((entry) => entry.id === updated.pinnedMessage.id).length, 1)
})
test('pinned messages stay in the live feed after older chat rolls out', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { game, host, a } = await setup()
  const { state: sent } = await host({ action: 'sendChat', message: 'Meet at the gate' })
  const [pinned] = sent.feed
  await host({ action: 'pinChat', id: pinned.id })
  for (let index = 1; index <= 100; index++) {
    t.mock.timers.tick(1000)
    await a({ action: 'sendChat', message: 'Update ' + index })
  }
  assert.equal(game.g.chat.some((entry) => entry.id === pinned.id), false)
  const current = await host.read()
  assert.equal(current.feed[0].message, 'Update 100')
  assert.deepEqual(current.feed.at(-1), pinned)
  const { state: unpinned } = await host({ action: 'pinChat', id: null })
  assert.equal(unpinned.feed.some((entry) => entry.id === pinned.id), false)
})
test('chat enforces a one-second cooldown across sessions for the same player', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { a, b, client } = await setup()
  const otherDevice = client()
  await otherDevice({ action: 'join', name: 'Sam' })

  const first = { action: 'sendChat', message: 'First', request: uid() }
  const { state } = await a(first)
  assert.equal(state.chatAvailableAt, state.now + 1000)
  assert.match(render(state, 'Game'), /class="primary" disabled>Send<\/button>/)
  assert.equal((await otherDevice.read()).chatAvailableAt, state.chatAvailableAt)
  assert.equal((await a(first)).state.feed.length, 1)
  await b({ action: 'sendChat', message: 'A different player can send' })

  t.mock.timers.tick(999)
  const blocked = await otherDevice({ action: 'sendChat', message: 'Too soon' }, 429)
  assert.equal(blocked.error, 'Wait one second between messages.')
  t.mock.timers.tick(1)
  assert.doesNotMatch(render(await a.read(), 'Game'), /disabled>Send<\/button>/)
  const { state: next } = await otherDevice({ action: 'sendChat', message: 'Ready again' })
  assert.equal(next.chatAvailableAt, next.now + 1000)
  assert.equal(next.feed[0].message, 'Ready again')
})
test('moderators can send twice as many characters as players', async () => {
  const { host, a } = await setup()
  await a({ action: 'sendChat', message: 'p'.repeat(301) }, 400)
  await host({ action: 'sendChat', message: 'm'.repeat(601) }, 400)

  const { state: player } = await a({ action: 'sendChat', message: 'p'.repeat(300) })
  const { state: moderator } = await host({ action: 'sendChat', message: 'm'.repeat(600) })
  assert.equal(player.feed[0].message.length, 300)
  assert.equal(moderator.feed[0].message.length, 600)
  assert.match(render(player, 'Game'), /name="message"[^>]*maxlength="300"/)
  assert.match(render(moderator, 'Queue'), /name="message"[^>]*maxlength="600"/)
})
test('chat uses the signed-in sender and appears in the feed and in game history', async () => {
  const { game, db, client, host, a, b, start } = await setup()
  await client()({ action: 'sendChat', message: 'Hello' }, 401)
  await a({ action: 'sendChat', message: '  ' }, 400)
  const { receipt: icon } = await host({ action: 'icon', team: game.g.teams[0].id })
  await host({ action: 'setFeedMode', mode: 'off' })
  const revision = game.g.revision
  const request = uid()
  const chat = { action: 'sendChat', request, message: '  Meet at <north gate>  ', name: 'Mo', team: game.g.teams[1].id }
  await a(chat)
  await a(chat)
  await host({ action: 'sendChat', message: 'Sounds good', revision: -1 })
  assert.equal(game.g.revision, revision)
  const { feed } = await b.read()
  assert.deepEqual(feed.map(({ kind, name, message, icon }) => ({ kind, name, message, icon })), [
    { kind: 'chat', name: 'Moderator', message: 'Sounds good', icon: undefined },
    { kind: 'chat', name: 'Sam', message: 'Meet at <north gate>', icon },
  ])
  assert.equal(feed[1].sender, undefined)
  assert.equal((await client().read()).feed, undefined)
  assert.deepEqual(new Game(db).g.chat.map((entry) => entry.message), ['Meet at <north gate>', 'Sounds good'])
  const page = render(await b.read(), 'Game')
  assert.match(page, new RegExp(`class="chat-avatar"[^>]*><img class="team-icon" src="/api/image/${icon}"`))
  assert.match(page, /class="chat-bubble"><span class="player-name">Sam<\/span> Meet at &lt;north gate&gt;/)
  assert.match(page, /Meet at &lt;north gate&gt;[\s\S]*Sounds good/)
  assert.match(page, /id="feed-chat"/)
  assert.doesNotMatch(page, /own-chat-message/)
  assert.match(render(await a.read(), 'Game'), /<li class="chat-message own-chat-message">[\s\S]*<span class="player-name">Sam<\/span> Meet at &lt;north gate&gt;/)

  await start()
  await host({ action: 'reset', keep: false })
  const reset = await host.read()
  assert.ok(reset.feed.every((entry) => entry.archived))
  assert.equal(reset.feed.filter((entry) => entry.kind === 'chat').length, 2)
  assert.deepEqual(reset.feed.map((entry) => entry.kind).filter((kind) => kind !== 'chat'),
    ['gameResult', 'roundStart', 'immunityStart', 'gameStart'])
  assert.match(render(reset, 'Queue'), /Meet at &lt;north gate&gt;[\s\S]*Sounds good[\s\S]*class="feed-result"><strong>Game ended early\.<\/strong>/)
  assert.doesNotMatch(render(reset, 'Queue'), /data-do="pinChat"/)
  assert.match(render(reset, 'History'), /class="chat-bubble"><span class="player-name">Sam<\/span> Meet at &lt;north gate&gt;/)
  assert.deepEqual(await host.read('image/' + icon), sample)
})
test('moderator controls when players can see check-in photos in the event feed', async () => {
  const { game, host, a, b, start } = await setup()
  await host({ action: 'saveTeam', team: game.g.teams[0].id, name: 'dfsa' })
  await host({ action: 'saveTeam', team: game.g.teams[1].id, name: 'Blue' })
  await start()
  const announcements = ['roundStart', 'immunityStart', 'gameStart']
  const moderator = await host.read()
  assert.equal(moderator.feedMode, 'both')
  assert.match(render(moderator, 'Game'), /<option value="both" selected>Eliminations and check-ins<\/option>/)
  await a({ action: 'setFeedMode', mode: 'both' }, 403)
  await host({ action: 'setFeedMode', mode: 'unknown' }, 400)
  const upload = { action: 'check', id: game.g.checkpoints[0].id }
  const denied = await a(upload)
  await b.read('image/' + denied.receipt, 403)
  const feedBeforeApproval = await b.read()
  assert.deepEqual(feedBeforeApproval.feed.map((entry) => entry.kind), announcements)
  assert.doesNotMatch(render(feedBeforeApproval, 'Game'), /No events yet\./)
  assert.match(render(feedBeforeApproval, 'Game'), /id="feed-chat"/)
  await b.read('image/' + denied.receipt, 403)
  await host({ action: 'reviewCheck', id: denied.receipt, approve: false })
  assert.deepEqual((await b.read()).feed.map((entry) => entry.kind), announcements)
  await b.read('image/' + denied.receipt, 403)
  const check = await a(upload)
  await host({ action: 'reviewCheck', id: check.receipt, approve: true })
  assert.equal((await b.read()).feed.find((entry) => entry.kind === 'checkIn').photo, check.receipt)
  assert.deepEqual(await b.read('image/' + check.receipt), sample)
  await host({ action: 'setFeedMode', mode: 'eliminations' })
  assert.equal((await host({ action: 'setFeedMode', mode: 'tags' })).state.feedMode, 'eliminations')
  await b.read('image/' + check.receipt, 403)
  const elimination = await a({ action: 'eliminate', id: game.g.teams[1].id })
  assert.deepEqual((await b.read()).feed.map((entry) => entry.kind), announcements)
  await host({ action: 'review', id: game.g.claims[0].id, approve: true })
  const eliminated = (await b.read()).feed.find((entry) => entry.kind === 'elimination')
  assert.equal(eliminated.photo, elimination.receipt)
  assert.equal(eliminated.message, 'dfsa Sam eliminated Blue.')
  await b.read('image/' + elimination.receipt)

  await host({ action: 'setFeedMode', mode: 'both' })
  const combined = await b.read()
  assert.deepEqual(combined.feed.map((entry) => entry.kind).sort(), ['checkIn', 'elimination', 'gameResult', ...announcements].sort())
  assert.match(render(combined, 'Game'), /Round status[\s\S]*aria-label="Feed"[\s\S]*data-do="photo"/)
  const feedHTML = render(combined, 'Game')
  assert.match(feedHTML, new RegExp('class="feed-card"[^>]*data-id="' + check.receipt + '"'))
  assert.match(feedHTML, /<img class="team-icon"[^>]*><strong class="team-name">dfsa<\/strong> checked in at <span data-place-name="test-landmark" data-place-fallback="Checkpoint 1" data-defer-place-name>Loading landmark…<\/span>\.[\s\S]*View photo/)
  assert.deepEqual(await b.read('image/' + check.receipt), sample)
  const { state: withChat } = await b({ action: 'sendChat', message: 'A regular chat message' })
  const withoutChat = render(withChat, 'Game', false, true)
  assert.match(withoutChat, new RegExp('class="feed-card"[^>]*data-id="' + check.receipt + '"'))
  assert.doesNotMatch(withoutChat, /A regular chat message/)

  const onlyChecks = await host({ action: 'setFeedMode', mode: 'checkIns' })
  assert.deepEqual(onlyChecks.state.feed.filter((entry) => entry.kind === 'checkIn').map(({ message, placeId }) => ({ message, placeId })), [
    { message: 'dfsa checked in', placeId: 'test-landmark' },
  ])
  const disabled = await host({ action: 'setFeedMode', mode: 'off' })
  assert.deepEqual(disabled.state.feed.map(({ kind }) => kind).sort(), ['chat', 'gameResult', ...announcements].sort())
  const hiddenChat = render(await b.read(), 'Game', false, true)
  assert.match(hiddenChat, /class="feed-result">/)
  assert.doesNotMatch(hiddenChat, /A regular chat message/)
  await host({ action: 'reset', keep: true })
  await host({ action: 'setFeedMode', mode: 'both' })
  assert.ok((await b.read()).feed.every((entry) => !entry.photo))
  await b.read('image/' + check.receipt, 403)
})
test('archive rotation, stale match rejection, icon reuse and restart', async () => {
  const { game, db, host, a, start } = await setup()
  const { receipt: icon } = await host({ action: 'icon', team: game.g.teams[0].id })
  const first = game.g.id
  const evidence = []
  for (let i = 0; i < 4; i++) {
    await start()
    const { receipt } = await a({ action: 'check', id: game.g.checkpoints[0].id })
    evidence.push(receipt)
    await host({ action: 'reviewCheck', id: receipt, approve: true })
    await host({ action: 'reset', keep: true })
  }
  assert.equal(game.g.archives.length, 3)
  await a({ action: 'check', match: first }, 409)
  await host.read('image/' + evidence[0], 404)
  assert.deepEqual(await host.read('image/' + evidence.at(-1)), sample)
  assert.deepEqual(await a.read('image/' + evidence.at(-1)), sample)
  await a.read('image/' + evidence.at(-2), 403)
  assert.ok((await a.read()).feed.some((entry) => entry.archived && entry.photo === evidence.at(-1)))
  await host.read('archive/' + game.g.archives[0].id, 404)
  const history = (await host.read()).history
  assert.equal(history.length, 3)
  assert.ok(history.every((game) => game.events.some(({ message }) => message === 'Team 1 checked in')))
  assert.equal((await a.read()).history, undefined)
  assert.deepEqual(await a.read('image/' + icon), sample)
  assert.equal(new Game(db).g.id, game.g.id)
})
test('the feed keeps the previous match and its result while rendering older entries in batches', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { game, db, host, a, b, start } = await setup()
  await start()
  for (let index = 1; index <= 55; index++) {
    await a({ action: 'sendChat', message: 'Match message ' + index })
    t.mock.timers.tick(2500)
  }
  const check = await a({ action: 'check', id: game.g.checkpoints[0].id })
  await host({ action: 'reviewCheck', id: check.receipt, approve: true })
  await a({ action: 'eliminate', id: game.g.teams[1].id })
  await host({ action: 'review', id: game.g.claims[0].id, approve: true })
  const finalFeed = render(await b.read(), 'Game')
  assert.match(finalFeed, /class="feed-card-message"[\s\S]*eliminated[\s\S]*class="feed-result"><strong>[\s\S]*Team 1<\/strong> wins\./)
  await host({ action: 'reset', keep: true })
  const { state: lobby } = await host({ action: 'sendChat', message: 'Ready for the rematch' })
  const page = render(lobby, 'Queue')
  assert.match(page, /data-do="olderFeed"/)
  assert.doesNotMatch(page, /Match message 1<\/div>/)
  assert.match(page, /class="feed-result"[\s\S]*Team 1<\/strong> wins\.[\s\S]*Ready for the rematch/)
  assert.equal(page.match(/<li class="chat-message"/g).length, 46)
  const expanded = render(lobby, 'Queue', false, false, 100)
  assert.match(expanded, /Match message 1<\/div>/)
  assert.doesNotMatch(expanded, /data-do="olderFeed"/)
  assert.equal(expanded.match(/data-do="pinChat"/g).length, 1)
  assert.deepEqual(await b.read('image/' + check.receipt), sample)
  const { state: chatOnly } = await host({ action: 'setFeedMode', mode: 'off' })
  assert.ok(chatOnly.feed.some((entry) => entry.kind === 'gameResult'))
  assert.ok(chatOnly.feed.every((entry) => !entry.photo))
  await b.read('image/' + check.receipt, 403)
  assert.ok(new Game(db).g.archives[0].feed.some((entry) => entry.kind === 'gameResult'))
})
test('moderator text styles only names and archived mentions retain their team photo', async () => {
  const { game, db, host, a, client, start } = await setup()
  const [one, two] = game.g.teams
  await host({ action: 'saveTeam', team: one.id, name: 'Red & Blue' })
  await host({ action: 'saveTeam', team: two.id, name: 'Red' })
  await host({ action: 'saveTeam', name: 'Gold' })
  await client()({ action: 'join', name: 'Red' })
  await start()
  const [redAndBlue, red] = game.g.teams
  const { state } = await host({ action: 'pause', reason: 'Sam, meet Red & Blue, then Team Red and Gold. Redder or Red?' })
  const status = render(state, 'Game').match(/<p class="round-phase-message">(.*?)<\/p>/)[1]
  assert.equal(status, '<span class="player-name">Sam</span>, meet ' +
    `<img class="team-icon" src="/api/image/${redAndBlue.icon}" alt="" loading="lazy">` +
    '<strong class="team-name">Red &amp; Blue</strong>, then ' +
    `<img class="team-icon" src="/api/image/${red.icon}" alt="" loading="lazy">` +
    '<strong class="team-name">Team Red</strong> and <strong class="team-name">Gold</strong>. Redder or Red?')
  await host({ action: 'resume' })

  const { receipt } = await a({ action: 'check', id: game.g.checkpoints[0].id })
  await host({ action: 'reviewCheck', id: receipt, approve: true })
  await host({ action: 'reset', keep: false })
  const history = render(await host.read(), 'History')
  assert.match(history, new RegExp(`image/${redAndBlue.icon}"[^>]*><strong class="team-name">Team Red &amp; Blue</strong> checked in`))
  assert.deepEqual(await host.read('image/' + redAndBlue.icon), sample)
  assert.deepEqual(await host.read('image/' + red.icon), sample)

  const saved = structuredClone(game.g)
  const entry = saved.archives[0].events.find((event) => event.photo === receipt)
  entry.teamMentions = [{ at: 0, icon: redAndBlue.icon }]
  delete entry.mentions
  db.run('UPDATE state SET data=? WHERE id=1', JSON.stringify(saved))
  const legacy = new Game(db).g.archives[0].events.find((event) => event.photo === receipt)
  assert.deepEqual(legacy.mentions, [{ kind: 'team', at: 0, length: 'Team Red & Blue'.length, icon: redAndBlue.icon }])
})
test('21 clients polling and simultaneous uploads count only one per team', async () => {
  const { game, client, host, a, b, start } = await setup()
  const phones = [a, b]
  for (let i = 2; i < 20; i++) {
    const user = client()
    await user({ action: 'join', name: 'Player ' + i })
    await user({ action: 'team', team: game.g.teams[i % 2].id })
    phones.push(user)
  }
  await host({ action: 'settings', seconds: 60, immunity: 10 })
  await start()
  const version = game.g.version
  await Promise.all([...phones, host].map((p) => p.read()))
  assert.equal(game.g.version, version)
  const replies = await Promise.all(phones.map((p) => p({ action: 'check', id: game.g.checkpoints[0].id })))
  const receipts = new Set(replies.map((r) => r.receipt))
  assert.equal(receipts.size, 2)
  assert.equal(game.g.photos.filter((photo) => photo.kind === 'checkpoints').length, 2)
  game.tick(game.g.deadline)
  assert.equal(game.g.phase, 'review')
  for (const receipt of receipts) await host({ action: 'reviewCheck', id: receipt, approve: true })
  assert.equal(game.g.phase, 'waiting')
  assert.equal(game.g.archives.length, 0)
  await host({ action: 'reset' })
  assert.equal(game.g.archives.length, 1)
})
