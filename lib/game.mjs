// All decisions run synchronously inside one SQLite transaction.
import { defaultFreeMisses, freeMissLimit, roundPlan } from '../public/rounds.js'
import { nameMentions } from '../public/name-mentions.js'
import { validFloor } from '../public/place-picker.js'
import { customMap, storeAt } from '../public/custom-maps.js'

export const uid = () => crypto.randomUUID()
export function requireGame(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status })
}
function label(value, max = 28) {
  const s = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  requireGame(s && s.length <= max && !/[\x00-\x1f]/.test(s), 'Enter 1–' + max + ' characters.')
  return s
}
function integer(v, min, max) {
  requireGame(
    Number.isInteger(v) && v >= min && v <= max,
    'Choose a number from ' + min + ' to ' + max + '.'
  )
  return v
}
const team = (name) => ({ id: uid(), name, icon: null, misses: 0, eliminations: 0 })
const feedModes = ['off', 'eliminations', 'checkIns', 'both']
const defaultFeedMode = 'both'
const feedLimitPerGame = 150
const defaultLoginPin = '1111'
const defaultAllCheckedInSeconds = 30
const chatCooldownMs = 1000
const chatCharacterLimit = (session) => 300 * (session.mod ? 2 : 1)
const chatAuthor = (session) => session.mod ? 'moderator' : session.player
const chatAvailableAt = (g, session) => g.chatCooldowns?.[chatAuthor(session)] ?? 0
export function lobby() {
  return {
    id: uid(),
    phase: 'lobby',
    version: 0,
    revision: 0,
    round: 0,
    roundSeconds: null,
    allCheckedInSeconds: defaultAllCheckedInSeconds,
    roundAllCheckedInSeconds: null,
    interruptedRound: null,
    excusedCheckIns: [],
    upcomingPrompt: '',
    turn: uid(),
    deadline: null,
    started: null,
    teams: [],
    players: [],
    settings: { seconds: 300, immunity: 300, freeMisses: defaultFreeMisses, meeting: '', boundary: '' },
    queue: [],
    checkpointsPerRound: 1,
    roundOverrides: {},
    mallPlaceId: null,
    customMapId: null,
    checkpoints: [],
    photos: [],
    claims: [],
    checks: [],
    events: [],
    chat: [],
    chatCooldowns: {},
    pinnedMessage: null,
    feedMode: defaultFeedMode,
    loginPin: defaultLoginPin,
    receipts: {},
    archives: [],
    log: [],
    invites: [],
    sessions: [],
  }
}
const members = (g, t) => g.players.filter((p) => p.team === t.id)
export const alive = (g) => g.teams.filter((t) => t.misses <= freeMissLimit(g) && members(g, t).some((p) => !p.out))
const pending = (g) => g.claims.find((c) => c.status === 'pending')
const currentCheck = (g, id) => g.checks.find((c) => c.turn === g.turn && c.team === id && !c.invalid)
const reviewingCheckIns = (g) => g.phase === 'live' || (g.phase === 'paused' && g.previous === 'live') ||
  (g.phase === 'review' && !g.partial)
const eliminatedReason = 'team eliminated'
function rejectElimination(claim, now) {
  claim.status = 'rejected'
  claim.reviewedAt = now
}
function denyCheck(check, now) {
  check.invalid = true
  check.deniedAt = now
}
function rejectEliminatedSubmissions(g, now) {
  const survivingTeams = new Set(alive(g).map((team) => team.id))
  const eliminatedPlayers = new Set(g.players.filter((player) => player.team && !survivingTeams.has(player.team))
    .map((player) => player.id))
  let changed = false
  for (const claim of g.claims) {
    if (claim.status !== 'pending' || !eliminatedPlayers.has(claim.player)) continue
    rejectElimination(claim, now)
    claim.reason = eliminatedReason
    changed = true
  }
  if (reviewingCheckIns(g)) {
    for (const check of g.checks) {
      if (check.turn !== g.turn || check.invalid || check.approved || survivingTeams.has(check.team)) continue
      denyCheck(check, now)
      check.reason = eliminatedReason
      changed = true
    }
  }
  return changed
}
export const usage = (g) => g.photos.reduce((sum, f) => sum + f.size, 0)
function event(g, entry, time) {
  g.events.push({ id: uid(), time, ...entry })
  if (g.events.length > 300) g.events.shift()
}
const teamLabel = (name) => /^team(?:\s|$)/i.test(name) ? name : 'Team ' + name
const savedTeamName = (name) => name
const teamText = (team, text = team.name) => ({ text, kind: 'team', icon: team.icon })
const playerText = (text) => ({ text, kind: 'player' })
function attackerText(name, team, formatTeam = teamLabel) {
  const player = name ? playerText(name) : 'Unknown player'
  return team ? [teamText(team, formatTeam(team.name)), ' ', player] : [player]
}
function eliminationMessage(author, authorTeam, victim, victimTeam, formatTeam = teamLabel) {
  return messageWithNames(...attackerText(author, authorTeam, formatTeam), ' eliminated ',
    victimTeam ? teamText(victimTeam, formatTeam(victimTeam.name)) : playerText(victim), '.')
}
function messageWithNames(...parts) {
  let message = ''
  const mentions = []
  for (const part of parts) {
    if (typeof part === 'string') {
      message += part
    } else {
      const { text, ...name } = part
      mentions.push({ ...name, at: message.length, length: text.length })
      message += text
    }
  }
  return { message, mentions }
}
function addChatMessage(g, entry) {
  g.chat ??= []
  g.chat.push(entry)
  if (g.chat.length > 100) g.chat.shift()
}
export function migratePinnedMessage(g, now = Date.now()) {
  if (g.statusMessage && !g.pinnedMessage) {
    const entry = { id: uid(), name: 'Moderator', message: g.statusMessage, time: now }
    addChatMessage(g, entry)
    g.pinnedMessage = entry
  }
  delete g.statusMessage
  g.pinnedMessage ??= null
  return g
}
function reasonEvent(g, prefix, now) {
  event(g, {
    message: prefix + g.reason,
    mentions: nameMentions(g.reason, g.teams, g.players).map((name) => ({ ...name, at: prefix.length + name.at })),
  }, now)
}
function phase(g, name, deadline = null) {
  g.phase = name
  g.deadline = deadline
  g.revision++
}
export const readyToResume = (g) => g.phase === 'waiting' && g.queue.length >= roundPlan(g).count
function shortenRoundAfterCheckIns(g, now) {
  const paused = g.phase === 'paused' && g.previous === 'live'
  if (g.phase !== 'live' && !paused) return
  const cap = g.roundAllCheckedInSeconds * 1000
  if (!cap || (paused ? g.remaining : g.deadline - now) <= cap) return
  const teams = alive(g)
  if (!teams.length || teams.some((team) => !currentCheck(g, team.id)?.approved)) return
  if (paused) g.remaining = cap
  else g.deadline = now + cap
  g.revision++
}
function reveal(g, now, replace = false) {
  const { count, seconds } = roundPlan(g, replace ? g.round : g.round + 1)
  if (g.queue.length < count) return phase(g, 'waiting')
  if (!replace) {
    delete g.roundOverrides?.[g.round]
    g.round++
    g.roundSeconds = seconds
    g.roundAllCheckedInSeconds = g.allCheckedInSeconds
    g.prompt = g.upcomingPrompt ?? ''
  }
  g.checkpoints = g.queue.splice(0, count)
  const announcement = {
    kind: 'roundStart',
    round: g.round,
    message: `Round ${g.round} started.`,
    checkpoints: g.checkpoints.map(({ name, placeId, floor }) => ({ name, placeId, floor })),
  }
  const original = replace && g.events.findLast((entry) => entry.kind === 'roundStart' && entry.round === g.round)
  if (original) original.checkpoints = announcement.checkpoints
  else event(g, announcement, now)
  g.turn = uid()
  g.interruptedRound = null
  g.excusedCheckIns = []
  phase(g, 'live', now + (g.roundSeconds ?? g.settings.seconds) * 1000)
}
function archive(g, now) {
  if (!g.started) return
  const feed = matchFeed(g, g.feedMode ?? defaultFeedMode)
  if (!g.result) feed.unshift({ id: g.id, kind: 'gameResult', message: 'Game ended early.', time: now })
  const events = historyEvents(g)
  const existing = g.archives.find((a) => a.id === g.id)
  if (existing) {
    Object.assign(existing, { events, feed })
    return
  }
  g.archives.unshift({ id: g.id, time: now, started: g.started, finished: !!g.result, events, feed })
  g.archives.length = Math.min(3, g.archives.length)
}
function finish(g, now) {
  const winners = alive(g)
  const reason = winners.length ? 'Last team standing' : 'No team survived'
  g.result = { winners: winners.map((t) => t.id), reason }
  const [winner] = winners
  const resultMessage = winner ? messageWithNames(teamText(winner, teamLabel(winner.name)), ' wins.') : { message: 'Game ended in a draw.' }
  event(g, { ...resultMessage, kind: 'gameResult' }, now)
  phase(g, 'finished')
  archive(g, now)
}
function settle(g, now) {
  if (pending(g)) return
  const survivingTeams = alive(g)
  if (!g.partial) {
    const checks = survivingTeams.map((team) => currentCheck(g, team.id))
    if (checks.some((check) => check && !check.approved)) return
    for (const [index, t] of survivingTeams.entries()) {
      if (!checks[index]?.approved && !g.excusedCheckIns?.includes(t.id)) {
        t.misses++
        if (t.misses > freeMissLimit(g)) {
          members(g, t).forEach((p) => (p.out ||= `Missed ${t.misses} ${t.misses === 1 ? 'checkpoint' : 'checkpoints'}`))
          event(g, messageWithNames(teamText(t), ` is out after ${t.misses} ${t.misses === 1 ? 'miss' : 'misses'}.`), now)
        }
      }
    }
  }
  if (alive(g).length <= 1) finish(g, now)
  else reveal(g, now)
}
function closeRound(g, now, partial = false) {
  g.checkpoints = []
  g.partial = partial
  phase(g, 'review')
  settle(g, now)
}
function settleElimination(g, victims, now) {
  rejectEliminatedSubmissions(g, now)
  for (const other of g.claims) {
    if (other.status !== 'pending') continue
    const targetOut = other.targetTeam
      ? !g.players.some((p) => p.team === other.targetTeam && !p.out)
      : victims.some((p) => p.id === other.target)
    if (targetOut) other.status = 'duplicate'
  }
  if (g.phase === 'review') settle(g, now)
  else if (alive(g).length <= 1) {
    g.interruptedRound = {
      phase: g.phase,
      checkpoints: g.checkpoints,
      remaining: g.deadline == null ? null : Math.max(0, g.deadline - now),
    }
    closeRound(g, now, true)
  } else shortenRoundAfterCheckIns(g, now)
}
function restoreTeam(g, team, now) {
  const players = members(g, team)
  requireGame(players.length && (team.misses > freeMissLimit(g) || players.every((p) => p.out)), 'Choose an eliminated team.', 409)
  for (const player of players) player.out = null
  team.misses = Math.min(team.misses, freeMissLimit(g))
  g.revision++

  const wasFinished = g.phase === 'finished'
  if (wasFinished) {
    const outcome = g.events.at(-1)
    if (outcome?.kind === 'gameResult' || outcome?.message.endsWith(' wins.') ||
      outcome?.message === 'Game ended in a draw.') g.events.pop()
    g.archives = g.archives.filter((game) => game.id !== g.id)
    g.result = null
  }
  event(g, { ...messageWithNames('Moderator restored ', teamText(team), '.'), kind: 'teamRestored' }, now)
  if (alive(g).length >= 2 && (wasFinished || (g.phase === 'review' && g.interruptedRound))) {
    const interrupted = g.interruptedRound
    g.interruptedRound = null
    g.partial = false
    if (interrupted) {
      g.checkpoints = interrupted.checkpoints
      phase(g, interrupted.phase, interrupted.remaining == null ? null : now + interrupted.remaining)
    } else reveal(g, now)
  } else if (wasFinished) finish(g, now)
  else if (g.phase === 'review') {
    (g.excusedCheckIns ??= []).push(team.id)
    settle(g, now)
  }
}
function endTimedPhase(g, now) {
  if (g.phase === 'immunity') reveal(g, now)
  else if (g.phase === 'live') closeRound(g, now)
}
export function advance(g, now) {
  if (readyToResume(g)) reveal(g, now)
  else if (g.deadline && now >= g.deadline) endTimedPhase(g, now)
  else return false
  g.version++
  return true
}
function decide(g, a, now) {
  const c = pending(g)
  requireGame(c && c.id === a.id, 'Review the oldest pending elimination first.', 409)
  const victim = g.players.find((p) => p.id === c.target)
  const victimTeam = g.teams.find((t) => t.id === c.targetTeam)
  const author = g.players.find((p) => p.id === c.player)
  if (a.approve === true) {
    const authorTeam = g.teams.find((t) => t.id === (c.team ?? author.team))
    c.status = 'approved'
    const victims = victimTeam ? members(g, victimTeam).filter((p) => !p.out) : [victim]
    for (const player of victims) player.out = 'Eliminated by ' + author.name
    authorTeam.eliminations++
    event(g, {
      ...eliminationMessage(author.name, authorTeam, victim?.name, victimTeam),
      photo: c.photo,
      victims: victims.map((player) => player.id),
      by: author.name,
    }, now)
    settleElimination(g, victims, now)
  } else {
    rejectElimination(c, now)
    if (g.phase === 'review') settle(g, now)
  }
}
export function migrateEliminations(g, now = Date.now()) {
  if (g.feedMode === 'tags') g.feedMode = 'eliminations'
  for (const team of g.teams) {
    team.eliminations ??= team.tags ?? 0
    delete team.tags
  }
  for (const photo of g.photos) {
    if (photo.kind === 'tags') photo.kind = 'eliminations'
  }
  for (const archive of g.archives) {
    for (const photo of archive.photos ?? []) {
      if (photo.kind === 'tags') photo.kind = 'eliminations'
    }
  }
  for (const entry of g.log) {
    if (entry.action === 'tag') entry.action = 'eliminate'
  }
  if (g.started && g.phase !== 'finished' && rejectEliminatedSubmissions(g, now)) {
    g.revision++
    if (g.phase === 'review') settle(g, now)
  }
  return g
}
const validPlaceId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(id)
function queueCheckpoint(g, v) {
  requireGame(g.queue.length < 160, 'The checkpoint queue is full.')
  if (g.customMapId) {
    const store = storeAt(g.customMapId, v.storeId)
    requireGame(store && v.placeId === undefined, 'Choose a location on the selected map.')
    const { storeId, name, floor } = store
    requireGame(![...g.queue, ...g.checkpoints].some((s) => s.storeId === storeId),
      'This location is already queued or live.')
    g.queue.push({ id: uid(), storeId, name, floor, customMapId: g.customMapId })
    return
  }
  const { placeId } = v
  requireGame(v.storeId === undefined && validPlaceId(placeId), 'Choose a Google Maps landmark.')
  if (g.mallPlaceId) {
    requireGame(v.mallPlaceId === g.mallPlaceId && placeId !== g.mallPlaceId, 'Choose a place inside the selected mall.')
  }
  requireGame(
    !g.queue.some((s) => s.placeId === placeId),
    'That checkpoint is already queued.'
  )
  let number = 1
  while (g.queue.some((s) => s.name === 'Checkpoint ' + number)) number++
  if (v.floor !== undefined) requireGame(validFloor(v.floor), 'Choose a valid checkpoint level.')
  g.queue.push({ id: uid(), name: 'Checkpoint ' + number, placeId, ...(v.floor && { floor: v.floor }) })
}
export function migrateCheckpoints(g) {
  delete g.mapView
  delete g.open
  g.checkpoints ??= g.spots ?? []
  g.checkpointsPerRound ??= g.spotsPerRound ?? 1
  g.allCheckedInSeconds ??= defaultAllCheckedInSeconds
  if (g.phase === 'live' || (g.phase === 'paused' && g.previous === 'live')) {
    g.roundAllCheckedInSeconds ??= g.allCheckedInSeconds
  }
  delete g.spots
  delete g.spotsPerRound
  const checkpoints = new Map([...(g.pool ?? []), ...g.checkpoints].map((checkpoint) => [checkpoint.id, checkpoint]))
  for (const check of g.checks) {
    if (check.checkpointId == null && check.spot != null) check.checkpointId = check.spot
    if (check.checkpointName == null && check.spotName != null) check.checkpointName = check.spotName
    delete check.spot
    delete check.spotName
    const checkpoint = checkpoints.get(check.checkpointId)
    if (!checkpoint) continue
    check.checkpointName ??= checkpoint.name
    check.placeId ??= checkpoint.placeId
  }
  for (const entry of g.log) {
    if (entry.action === 'queueSpot') entry.action = 'queueCheckpoint'
    if (entry.action === 'removeQueuedSpot') entry.action = 'removeQueuedCheckpoint'
  }
  if (!g.pool) return g
  delete g.pool
  delete g.excluded
  delete g.history
  if (g.phase !== 'live' && !(g.phase === 'paused' && g.previous === 'live')) g.checkpoints = []
  return g
}
function migrateSavedMentions(entry) {
  if (!entry.teamMentions || entry.mentions) return
  const { message } = entry
  const mentions = entry.teamMentions.map((name) => ({ ...name, kind: 'team', length: 0 }))
  const [team] = mentions
  if (mentions.length === 1) {
    const before = message.slice(0, team.at)
    const after = message.slice(team.at)
    const reviewed = before.match(/^(Rejected tag: |Duplicate tag: )(.+) → $/)
    const tagged = before.match(/^(.+) tagged $/)
    if (reviewed) {
      mentions.unshift({ kind: 'player', at: reviewed[1].length, length: reviewed[2].length })
      team.length = after.length
    } else if (tagged && after.endsWith('.')) {
      mentions.unshift({ kind: 'player', at: 0, length: tagged[1].length })
      team.length = after.length - 1
    } else if (team.at === 0) {
      const suffix = [' wins.', ' is out after two misses.', ' checked in', ' check-in denied']
        .find((suffix) => message.endsWith(suffix))
      if (suffix) team.length = message.length - suffix.length
    }
  }
  entry.mentions = mentions
  delete entry.teamMentions
}
function migrateEliminationWording(entry) {
  if (!entry.photo || entry.checkpoint || entry.kind === 'chat') return
  const { message } = entry
  const player = entry.mentions?.find((name) => name.kind === 'player')
  const review = message.match(/^(Rejected|Duplicate) tag: /)
  let old = ' tagged '
  let replacement = ' eliminated '
  let at = player ? player.at + player.length : message.indexOf(old)
  if (review && (!player || player.at >= review[0].length) && message.includes(' → ')) {
    at = 0
    old = review[0]
    replacement = review[1] + ' elimination: '
  } else if (!player && (!message.endsWith('.') || message.indexOf(old, at + old.length) !== -1)) {
    return
  }
  if (at < 0 || !message.startsWith(old, at)) return
  const end = at + old.length
  entry.message = message.slice(0, at) + replacement + message.slice(end)
  for (const mention of entry.mentions ?? []) {
    if (mention.at >= end) mention.at += replacement.length - old.length
  }
}
export function migrateMentions(g) {
  const teams = new Map(g.teams.map((team) => [team.id, team]))
  const players = new Map(g.players.map((player) => [player.id, player]))
  const claims = new Map(g.claims.map((claim) => [claim.photo, claim]))
  const winner = teams.get(g.result?.winners?.[0])
  for (const player of g.players) {
    if (player.out?.startsWith('Tagged by ')) player.out = 'Eliminated by ' + player.out.slice('Tagged by '.length)
  }
  for (const entry of g.events) {
    migrateSavedMentions(entry)
    const claim = claims.get(entry.photo)
    const attacker = players.get(claim?.player)
    const author = entry.by ?? attacker?.name
    const authorTeam = teams.get(claim?.team ?? attacker?.team)
    const target = teams.get(claim?.targetTeam)
    const player = players.get(claim?.target)?.name
    if (author && (target || player)) {
      const recipient = target ? teamText(target, teamLabel(target.name)) : playerText(player)
      const previous = messageWithNames(playerText(author), ' tagged ', recipient, '.')
      const previousWithTeam = messageWithNames(...attackerText(author, authorTeam), ' tagged ', recipient, '.')
      if (entry.message === previous.message || entry.message === previousWithTeam.message) {
        Object.assign(entry, eliminationMessage(author, authorTeam, player, target))
        continue
      }
    }
    migrateEliminationWording(entry)
    if (entry.mentions?.some((name) => name.length)) continue
    let rebuilt
    if (winner && entry.message === teamLabel(winner.name) + ' wins.') {
      rebuilt = messageWithNames(teamText(winner, teamLabel(winner.name)), ' wins.')
    } else if (!entry.photo) {
      const out = g.teams.find((team) => entry.message === team.name + ' is out after two misses.')
      if (out) rebuilt = messageWithNames(teamText(out), ' is out after two misses.')
      const prefix = ['Moderator paused play: ', 'Unsafe round restarted: '].find((prefix) => entry.message.startsWith(prefix))
      if (prefix) {
        entry.mentions = nameMentions(entry.message.slice(prefix.length), g.teams, g.players)
          .map((name) => ({ ...name, at: prefix.length + name.at }))
      }
    }
    if (rebuilt?.message === entry.message) entry.mentions = rebuilt.mentions
  }
  for (const archive of g.archives) {
    for (const entry of archive.events ?? []) {
      migrateSavedMentions(entry)
      migrateEliminationWording(entry)
    }
  }
  return g
}
export function reset(g, now, keep) {
  archive(g, now)
  const next = lobby()
  Object.assign(next, {
    archives: g.archives,
    log: g.log,
    version: g.version,
    revision: g.revision,
    settings: { ...next.settings, ...g.settings },
    mallPlaceId: g.mallPlaceId ?? null,
    customMapId: g.customMapId ?? null,
    upcomingPrompt: g.upcomingPrompt ?? '',
    checkpointsPerRound: g.checkpointsPerRound ?? next.checkpointsPerRound,
    allCheckedInSeconds: g.allCheckedInSeconds ?? next.allCheckedInSeconds,
    feedMode: g.feedMode ?? defaultFeedMode,
    loginPin: g.loginPin ?? defaultLoginPin,
    sessions: g.sessions.filter((s) => s.mod),
  })
  if (!g.started) next.chat = g.chat
  if (keep) {
    next.teams = g.teams.map((t) => ({ ...t, misses: 0, eliminations: 0 }))
    next.players = g.players.map((p) => ({ ...p, out: null }))
    next.sessions = g.sessions
    next.photos = g.photos.filter((f) => f.kind === 'icons')
  }
  Object.assign(g, next, {
    result: null,
    prompt: null,
    reason: null,
    partial: false,
    remaining: null,
    previous: null,
  })
}
export function command(g, s, a, now, bytes) {
  const isLobby = g.phase === 'lobby'
  const p = g.players.find((x) => x.id === s.player)
  const teamId = a.action === 'removeTeam' ? (a.id ?? a.team) : a.team
  const t = g.teams.find((x) => x.id === teamId)
  const requireLobby = () => requireGame(isLobby, 'Team setup is locked.')
  const mod = () => requireGame(s.mod, 'Moderator only.', 403)
  const requireTeam = () => requireGame(t, 'Choose a team.')
  let reply = {}
  switch (a.action) {
    case 'join': {
      requireGame(!s.id, 'Sign out to switch names.')
      requireGame(a.pin === (g.loginPin ?? defaultLoginPin), 'Incorrect Game PIN.', 403)
      const name = label(a.name, 22)
      const moderator = name.toLowerCase() === 'mod'
      let player = g.players.find((x) => x.name.toLowerCase() === name.toLowerCase())
      if (!moderator && !player) {
        requireGame(g.players.length < 60, 'This lobby is full.')
        player = { id: uid(), name, team: null, out: null }
        g.players.push(player)
      }
      Object.assign(s, { id: uid(), key: uid(), player: player?.id ?? null, mod: moderator, time: now })
      g.sessions.push(s)
      break
    }
    case 'team':
      requireLobby()
      requireGame(p, 'Players only.')
      if (a.team !== null) requireTeam()
      p.team = a.team
      break
    case 'saveTeam': {
      requireLobby()
      requireGame(s.mod || (p && (!a.team || (t && p.team === t.id))), 'Not your team.', 403)
      const name = label(a.name)
      requireGame(
        !g.teams.some((x) => x !== t && x.name.toLowerCase() === name.toLowerCase()),
        'Team name already in use.'
      )
      if (!t) {
        requireGame(!a.team && g.teams.length < 12, 'Cannot add this team.')
        g.teams.push(team(name))
      } else {
        t.name = name
      }
      break
    }
    case 'removeTeam':
      mod()
      requireLobby()
      requireTeam()
      for (const x of members(g, t)) x.team = null
      g.teams = g.teams.filter((x) => x !== t)
      g.photos = g.photos.filter((f) => f.id !== t.icon)
      break
    case 'removePlayer':
      mod()
      requireLobby()
      g.players = g.players.filter((x) => x.id !== a.id)
      g.sessions = g.sessions.filter((x) => x.player !== a.id)
      g.invites = g.invites.filter((x) => x.player !== a.id)
      delete g.chatCooldowns?.[a.id]
      break
    case 'setFeedMode':
      mod()
      requireGame(feedModes.includes(a.mode), 'Choose an event feed mode.')
      g.feedMode = a.mode
      break
    case 'sendChat': {
      requireGame(s.mod || p, 'Join the game first.', 401)
      const message = label(a.message, chatCharacterLimit(s))
      requireGame(typeof a.request === 'string' && /^[a-f0-9-]{20,50}$/.test(a.request), 'Missing message ID.')
      if (!g.chat?.some((entry) => (entry.request ?? entry.id) === a.request && entry.sender === s.id)) {
        requireGame(now >= chatAvailableAt(g, s), 'Wait one second between messages.', 429)
        addChatMessage(g, {
          id: uid(), request: a.request, sender: s.id, name: s.mod ? 'Moderator' : p.name,
          team: p?.team, message, time: now,
        })
        g.chatCooldowns ??= {}
        g.chatCooldowns[chatAuthor(s)] = now + chatCooldownMs
      }
      break
    }
    case 'pinChat': {
      mod()
      const entry = g.chat?.find((entry) => entry.id === a.id)
      requireGame(a.id === null || entry, 'That message is no longer in the feed.', 409)
      g.pinnedMessage = entry ?? null
      break
    }
    case 'setLoginPin':
      mod()
      requireGame(typeof a.pin === 'string' && /^[0-9]{1,32}$/.test(a.pin), 'Enter a PIN of 1 to 32 digits.')
      g.loginPin = a.pin
      break
    case 'settings':
      mod()
      requireLobby()
      g.settings = {
        seconds: integer(a.seconds, 10, 1800),
        immunity: integer(a.immunity, 5, 900),
        freeMisses: freeMissLimit(g),
        meeting: a.meeting ? label(a.meeting, 100) : '',
        boundary: a.boundary ? label(a.boundary, 120) : '',
      }
      break
    case 'start':
      mod()
      requireLobby()
      requireGame(
        g.teams.every((t) => !members(g, t).length || (t.icon && Array.isArray(a.photos) && a.photos.includes(t.icon))),
        'Confirm a group photo for every team before starting.'
      )
      if (a.immunity !== undefined) g.settings.immunity = integer(a.immunity, 5, 900)
      if (a.freeMisses !== undefined) g.settings.freeMisses = integer(a.freeMisses, 0, Number.MAX_SAFE_INTEGER - 1)
      g.started = now
      event(g, { kind: 'gameStart', message: 'Game started.' }, now)
      event(g, { kind: 'immunityStart', message: 'Immunity started.' }, now)
      phase(g, 'immunity', now + g.settings.immunity * 1000)
      break
    case 'setMallMode':
      mod()
      requireLobby()
      requireGame(!g.queue.length, 'Remove queued checkpoints before changing the play area.')
      if (a.customMapId != null) {
        requireGame(customMap(a.customMapId) && a.placeId == null, 'Choose a valid custom map.')
      } else {
        requireGame(a.placeId === null || validPlaceId(a.placeId), 'Choose a Google Maps shopping mall.')
      }
      g.mallPlaceId = a.placeId ?? null
      g.customMapId = a.customMapId ?? null
      break
    case 'queueCheckpoint':
      mod()
      queueCheckpoint(g, a)
      if (readyToResume(g)) reveal(g, now)
      break
    case 'setUpcomingRound':
      mod()
      if (a.prompt !== undefined) {
        requireGame(typeof a.prompt === 'string', 'Enter a photo prompt or leave it blank.')
        g.upcomingPrompt = a.prompt.trim() ? label(a.prompt, 120) : ''
      }
      g.checkpointsPerRound = integer(a.count, 1, 8)
      if (g.phase === 'live' || (g.phase === 'paused' && g.previous === 'live'))
        g.roundSeconds ??= g.settings.seconds
      g.settings.seconds = integer(a.seconds, 10, 1800)
      if (a.allCheckedInSeconds !== undefined) g.allCheckedInSeconds = integer(a.allCheckedInSeconds, 0, 1800)
      if (readyToResume(g)) reveal(g, now)
      break
    case 'setRoundOverride': {
      mod()
      const round = integer(a.round, g.round + 1, g.round + 161)
      const count = a.count == null ? null : integer(a.count, 1, 8)
      const seconds = a.seconds == null ? null : integer(a.seconds, 10, 1800)
      g.roundOverrides ??= {}
      if (count == null && seconds == null) delete g.roundOverrides[round]
      else g.roundOverrides[round] = { count, seconds }
      if (readyToResume(g)) reveal(g, now)
      break
    }
    case 'removeQueuedCheckpoint':
      mod()
      g.queue = g.queue.filter((x) => x.id !== a.id)
      break
    case 'pause':
      mod()
      requireGame(g.deadline, 'There is no running timer.')
      g.previous = g.phase
      g.remaining = g.deadline - now
      g.reason = label((typeof a.reason === 'string' && a.reason.trim()) || 'Stopped', 100)
      reasonEvent(g, 'Moderator paused play: ', now)
      phase(g, 'paused')
      break
    case 'endRound':
      mod()
      requireGame(g.deadline && ['immunity', 'live'].includes(g.phase), 'There is no active round or immunity to end.')
      event(g, { message: g.phase === 'immunity' ? 'Moderator ended immunity.' : 'Moderator ended the round.' }, now)
      endTimedPhase(g, now)
      break
    case 'skipRound':
      mod()
      requireGame(g.phase === 'live' || (g.phase === 'paused' && g.previous === 'live'), 'There is no round to skip.')
      event(g, { message: 'Moderator skipped round ' + g.round + '. No checkpoint misses were charged.' }, now)
      closeRound(g, now, true)
      break
    case 'resume':
      mod()
      requireGame(g.phase === 'paused', 'Not paused.')
      phase(g, g.previous, now + g.remaining)
      break
    case 'replace':
      mod()
      requireGame(
        g.phase === 'paused' && g.previous === 'live' && g.queue.length >= roundPlan(g, g.round).count && !pending(g),
        'Pause, resolve pending eliminations and queue a replacement first.'
      )
      reasonEvent(g, 'Unsafe round restarted: ', now)
      reveal(g, now, true)
      break
    case 'review':
      mod()
      decide(g, a, now)
      break
    case 'eliminateTeam': {
      mod()
      requireGame(!isLobby && g.phase !== 'finished', 'The game must be in play.', 409)
      const target = alive(g).find((team) => team.id === a.id)
      requireGame(target, 'Choose an active team.', 409)
      const victims = members(g, target).filter((player) => !player.out)
      for (const player of victims) player.out = 'The moderator eliminated your team'
      event(g, {
        ...messageWithNames('Moderator eliminated ', teamText(target), '.'),
        kind: 'elimination',
        victims: victims.map((player) => player.id),
      }, now)
      g.revision++
      settleElimination(g, victims, now)
      break
    }
    case 'restoreTeam': {
      mod()
      requireGame(!isLobby, 'The game must be in play or finished.', 409)
      const target = g.teams.find((team) => team.id === a.id)
      requireGame(target, 'Choose a team.')
      restoreTeam(g, target, now)
      break
    }
    case 'reviewCheck':
    case 'flag': {
      mod()
      const approve = a.action === 'reviewCheck' ? a.approve : false
      requireGame(typeof approve === 'boolean', 'Choose whether to approve or deny the check-in.')
      const c = g.checks.find((x) => x.photo === a.id && x.turn === g.turn && !x.invalid && !x.approved)
      requireGame(c && reviewingCheckIns(g), 'Check-in can no longer be reviewed.', 409)
      if (approve) {
        c.approved = true
        c.approvedAt = now
      } else {
        denyCheck(c, now)
      }
      if (g.phase === 'review') settle(g, now)
      else if (approve) shortenRoundAfterCheckIns(g, now)
      break
    }
    case 'icon':
    case 'check':
    case 'eliminate': {
      requireGame(bytes && bytes.byteLength, 'Choose a photo.')
      const id = uid()
      const kind = { icon: 'icons', check: 'checkpoints', eliminate: 'eliminations' }[a.action]
      if (a.action === 'icon') {
        mod()
        requireLobby()
        requireTeam()
        g.photos = g.photos.filter((f) => f.id !== t.icon)
        t.icon = id
      } else {
        requireGame(
          p?.team && !p.out && g.phase === 'live' && g.turn === a.turn,
          'Late or inactive. Refresh for the current round.',
          409
        )
        if (a.action === 'check') {
          const checkpoint = g.checkpoints.find((x) => x.id === a.id)
          requireGame(checkpoint, 'Choose a live checkpoint.')
          const prior = currentCheck(g, p.team)
          if (prior) return { receipt: prior.photo }
          g.checks.push({
            turn: g.turn, team: p.team, player: p.id, photo: id,
            checkpointId: checkpoint.id, checkpointName: checkpoint.name, placeId: checkpoint.placeId, time: now,
            ...(checkpoint.storeId && { floor: checkpoint.floor }),
          })
        } else {
          const victim = alive(g).find((team) => team.id === a.id && team.id !== p.team)
          requireGame(victim, 'Choose an active opposing team.')
          const reserve = alive(g).length * 500000
          requireGame(
            usage(g) + bytes.byteLength + reserve <= 100000000,
            'Space reserved for check-ins. Elimination submissions are closed.'
          )
          g.claims.push({
            id: uid(),
            player: p.id,
            team: p.team,
            targetTeam: victim.id,
            photo: id,
            status: 'pending',
            time: now,
            round: g.round,
          })
        }
      }
      requireGame(
        usage(g) + bytes.byteLength <= 100000000,
        'Game storage full. Call a safety stop.',
        507
      )
      g.photos.push({ id, kind, size: bytes.byteLength, round: g.round })
      reply.receipt = id
      break
    }
    case 'invite':
      mod()
      if (a.player)
        requireGame(
          g.players.some((x) => x.id === a.player),
          'Unknown player.'
        )
      g.invites = g.invites.filter((i) => i.expires > now && i.player !== (a.player || null))
      reply.token = uid()
      g.invites.push({ token: reply.token, player: a.player || null, expires: now + 300000 })
      break
    case 'reset':
      mod()
      reset(g, now, a.keep === true)
      break
    default:
      requireGame(false, 'Unknown command.')
  }
  return reply
}
function checkInsInFeed(mode) {
  return mode === 'checkIns' || mode === 'both'
}
function checkInEvent(g, check, teams, formatTeam = teamLabel) {
  const team = teams.get(check.team)
  return {
    ...messageWithNames(team ? teamText(team, formatTeam(team.name)) : 'Unknown team',
      check.invalid ? ' check-in denied' : ' checked in', check.reason ? ' (' + check.reason + ')' : ''),
    checkpoint: check.checkpointName || g.checkpoints.find((checkpoint) => checkpoint.id === check.checkpointId)?.name || 'Unknown checkpoint',
    placeId: check.placeId,
    ...(check.floor && { floor: check.floor }),
    time: check.deniedAt ?? check.approvedAt ?? check.time,
  }
}
function eventSummary(entry, claims) {
  const { message, photo, mentions, time } = entry
  return { message, photo, mentions, time: time ?? claims.get(photo)?.time }
}
function chatEntry(g, { id, name, team, message, time }) {
  return { id, kind: 'chat', name, team, message, time, icon: g.teams.find((t) => t.id === team)?.icon }
}
function chatEntries(g) {
  return (g.chat ?? []).slice().reverse().map((entry) => chatEntry(g, entry))
}
function historyEvents(g) {
  const players = new Map(g.players.map((player) => [player.id, player]))
  const teams = new Map(g.teams.map((team) => [team.id, team]))
  const claims = new Map(g.claims.map((claim) => [claim.photo, claim]))
  const events = [...g.events.slice().reverse().map((entry) => eventSummary(entry, claims)), ...chatEntries(g)]
  for (const check of g.checks.slice().reverse()) {
    if (check.approved || check.invalid) events.push({ ...checkInEvent(g, check, teams), photo: check.photo })
  }
  for (const claim of g.claims) {
    if (claim.status !== 'rejected' && claim.status !== 'duplicate') continue
    const author = players.get(claim.player)
    const authorTeam = teams.get(claim.team ?? author?.team)
    const team = teams.get(claim.targetTeam)
    const target = players.get(claim.target)?.name
    const prefix = claim.status === 'rejected' ? 'Rejected elimination: ' : 'Duplicate elimination: '
    events.push({
      ...messageWithNames(prefix, ...attackerText(author?.name, authorTeam), ' → ',
        team ? teamText(team) : target ? playerText(target) : 'Unknown opponent', claim.reason ? ' (' + claim.reason + ')' : ''),
      photo: claim.photo,
      time: claim.reviewedAt ?? claim.time,
    })
  }
  return events.sort((a, b) => (b.time ?? 0) - (a.time ?? 0))
}
export function canViewFeedCheckIn(g, photo) {
  return checkInsInFeed(g.feedMode ?? defaultFeedMode) &&
    g.checks.some((check) => check.photo === photo && check.approved && !check.invalid)
}
function previousGame(g) {
  return g.archives.find((archive) => archive.id !== g.id)
}
function visibleInFeed(entry, mode) {
  if (entry.kind === 'checkIn') return checkInsInFeed(mode)
  if (entry.kind === 'elimination' || entry.kind === 'teamRestored') return mode === 'eliminations' || mode === 'both'
  return true
}
function archivedFeed(archive) {
  if (archive.feed) return archive.feed
  const entries = archive.events.filter((entry) => entry.kind === 'chat').slice(0, feedLimitPerGame)
  const result = archive.finished && archive.events.find((entry) => !entry.kind && !entry.photo &&
    (entry.message === 'Game ended in a draw.' || (entry.mentions?.[0]?.at === 0 && entry.message.endsWith(' wins.'))))
  entries.push({
    id: archive.id, kind: 'gameResult', time: result?.time ?? archive.time,
    message: result?.message ?? (archive.finished ? 'Game ended.' : 'Game ended early.'),
    mentions: result?.mentions,
  })
  return entries.sort((a, b) => (b.time ?? 0) - (a.time ?? 0))
}
export function canViewPreviousFeedPhoto(g, photo) {
  const archive = previousGame(g)
  if (!archive) return false
  const mode = g.feedMode ?? defaultFeedMode
  return archivedFeed(archive).some((entry) => visibleInFeed(entry, mode) &&
    (entry.photo === photo || entry.icon === photo || entry.mentions?.some(({ icon }) => icon === photo)))
}
function matchFeed(g, mode) {
  const feed = chatEntries(g)
  const pinned = g.pinnedMessage
  if (pinned && !feed.some((entry) => entry.id === pinned.id)) feed.push(chatEntry(g, pinned))
  if (g.result) {
    const winners = g.teams.filter((team) => g.result.winners.includes(team.id))
    const winnerNames = winners.flatMap((team, index) => index ? [' & ', teamText(team)] : [teamText(team)])
    const result = winners.length
      ? messageWithNames(...winnerNames, winners.length === 1 ? ' wins.' : ' share the win.')
      : { message: 'Game ended in a draw.' }
    feed.push({ id: g.id, kind: 'gameResult', time: g.events.at(-1)?.time, ...result })
  }
  feed.push(...g.events.filter((entry) =>
    entry.kind === 'gameStart' || entry.kind === 'immunityStart' || entry.kind === 'roundStart').reverse())
  const teams = new Map(g.teams.map((team) => [team.id, team]))
  if (mode === 'eliminations' || mode === 'both') {
    const claims = new Map(g.claims.map((claim) => [claim.photo, claim]))
    const players = new Map(g.players.map((player) => [player.id, player]))
    for (const entry of g.events.slice().reverse()) {
      if (entry.kind === 'elimination' || entry.kind === 'teamRestored') {
        feed.push({ ...eventSummary(entry, claims), id: entry.id, kind: entry.kind })
        continue
      }
      if (!entry.photo) continue
      const summary = eventSummary(entry, claims)
      const claim = claims.get(entry.photo)
      const author = players.get(claim?.player)
      const authorName = entry.by ?? author?.name
      const authorTeam = teams.get(claim?.team ?? author?.team)
      const victim = players.get(claim?.target)
      const victimTeam = teams.get(claim?.targetTeam)
      if (authorName && (victimTeam || victim)) {
        Object.assign(summary, eliminationMessage(authorName, authorTeam, victim?.name, victimTeam, savedTeamName))
      }
      feed.push({ ...summary, kind: 'elimination' })
    }
  }
  if (checkInsInFeed(mode)) {
    for (const check of g.checks) {
      if (!check.approved || check.invalid) continue
      feed.push({ ...checkInEvent(g, check, teams, savedTeamName), kind: 'checkIn', photo: check.photo })
    }
  }
  return feed.sort((a, b) => (b.time ?? 0) - (a.time ?? 0))
    .filter((entry, index) => index < feedLimitPerGame || entry.kind === 'gameResult' ||
      (pinned && entry.id === pinned.id))
}
function eventFeed(g, mode) {
  const feed = matchFeed(g, mode)
  const archive = previousGame(g)
  if (archive) {
    for (const entry of archivedFeed(archive)) {
      if (visibleInFeed(entry, mode)) feed.push({ ...entry, archived: true })
    }
  }
  return mode === 'off' && !feed.length ? null : feed
}
export function view(g, s, now) {
  const {
    id,
    phase,
    settings,
    version,
    revision,
    round,
    turn,
    deadline,
    remaining,
    previous,
    reason,
    teams,
    players,
    checkpoints,
    events,
    prompt,
    result,
  } = g
  const basic = { id, phase, version, now, revision }
  if (!s) return basic
  const feedMode = g.feedMode ?? defaultFeedMode
  const v = {
    ...basic,
    mallPlaceId: g.mallPlaceId ?? null,
    customMapId: g.customMapId ?? null,
    settings,
    round,
    turn,
    deadline,
    remaining,
    previous,
    reason,
    teams,
    players,
    checkpoints,
    events,
    feed: eventFeed(g, feedMode),
    pinnedMessage: g.pinnedMessage ? chatEntry(g, g.pinnedMessage) : null,
    chatAvailableAt: chatAvailableAt(g, s),
    chatCharacterLimit: chatCharacterLimit(s),
    partial: g.partial ?? false,
    prompt: prompt || undefined,
    result,
    me: s.player,
    mod: s.mod,
  }
  if (s.mod)
    return {
      ...v,
      feedMode,
      queue: g.queue,
      checkpointsPerRound: g.checkpointsPerRound ?? 1,
      allCheckedInSeconds: g.allCheckedInSeconds,
      roundOverrides: g.roundOverrides ?? {},
      upcomingPrompt: g.upcomingPrompt ?? '',
      claims: g.claims,
      checks: g.checks,
      photos: g.photos,
      log: g.log,
      used: usage(g),
      history: [
        ...(g.started ? [{ id: g.id, started: g.started, current: !g.result, finished: !!g.result, events: historyEvents(g) }] : []),
        ...g.archives.filter((entry) => entry.id !== g.id)
          .map(({ id, started, finished, events }) => ({ id, started, finished, events })),
      ],
      sessionId: s.id,
    }
  const player = players.find((x) => x.id === s.player)
  const check = currentCheck(g, player.team)
  return {
    ...v,
    checked: check?.time,
    checkApproved: check?.approved === true,
    invalid: !check && g.checks.some((c) => c.turn === turn && c.team === player.team && c.invalid),
    mine: g.claims
      .filter((c) => c.player === player.id)
      .map(({ target, targetTeam, status, round }) => ({ target, targetTeam, status, round })),
  }
}
