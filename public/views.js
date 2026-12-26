import { freeMissLimit, roundPlan } from './rounds.js'
import { nameMentions } from './name-mentions.js'
import { customMap, storeAt } from './custom-maps.js'

export const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x]
  )
export const btn = (act, text, id = '', cls = '', disabled = false) =>
  `<button type="button" data-do="${act}" data-id="${esc(id)}" class="${cls}" ${disabled ? 'disabled' : ''}>${esc(text)}</button>`
export const image = (id) => '/api/image/' + id
export const teamIcon = (icon) => icon
  ? `<img class="team-icon" src="${esc(image(icon))}" alt="" loading="lazy">`
  : ''
const boldTeamName = (name) => name ? `<strong class="team-name">${esc(name)}</strong>` : ''
export const teamName = (team, fallback = '') => team ? teamIcon(team.icon) + boldTeamName(team.name) : esc(fallback)
export const playerName = (name) => name ? `<span class="player-name">${esc(name)}</span>` : ''
export function eventMessage({ message, mentions = [] }) {
  let html = ''
  let offset = 0
  for (const { at, length, kind, icon } of mentions) {
    const name = message.slice(at, at + length)
    html += esc(message.slice(offset, at))
    html += kind === 'team' ? teamIcon(icon) + boldTeamName(name) : playerName(name)
    offset = at + length
  }
  return html + esc(message.slice(offset))
}
const mentionedText = (g, message) => eventMessage({ message, mentions: nameMentions(message, g.teams, g.players) })
export const when = (n) => new Date(n).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
export const placeNameAttr = (s) => (s.placeId
  ? ` data-place-name="${esc(s.placeId)}" data-place-fallback="${esc(s.name || 'Checkpoint')}"` : '') +
  (s.floor ? ` data-place-floor="${esc(s.floor)}"` : '')
export const checkpointTitle = (name, floor) => floor ? `${name} · Level ${floor}` : name
export function checkpointLabel({ name, placeId, floor }) {
  const loading = placeId && /^Checkpoint(?: \d+)?$/.test(name)
  return esc(checkpointTitle(loading ? 'Loading landmark…' : name, floor))
}
const checkpointName = (name, placeId, floor) => placeId
  ? `<span${placeNameAttr({ name, placeId })} data-defer-place-name>${checkpointLabel({ name: name || 'Checkpoint', placeId })}</span>`
  : esc(checkpointTitle(name, floor))
export const checkpointPhoto = (s) => s.placeId
  ? `<figure class="checkpoint-photo" data-checkpoint-photo="${esc(s.placeId)}" hidden></figure>`
  : ''
const person = (g, id) => playerName(g.players.find((x) => x.id === id)?.name)
export function playerWithTeam(g, name) {
  const player = g.players.find((p) => p.name === name)
  const team = g.teams.find((t) => t.id === player?.team)
  return playerName(name) + (team ? ' (' + teamName(team) + ')' : '')
}
export function opposingTeams(g) {
  const team = g.players.find((p) => p.id === g.me)?.team
  const active = new Set(g.players.filter((p) => !p.out).map((p) => p.team))
  return g.teams.filter((t) => t.id !== team && active.has(t.id))
}
export function gamePhotoTargets(g) {
  return {
    check: g.checked == null ? g.checkpoints : [],
    eliminate: opposingTeams(g),
  }
}
const eliminationTarget = (g, claim) => claim.targetTeam
  ? teamName(g.teams.find((t) => t.id === claim.targetTeam), 'Unknown team')
  : person(g, claim.target)
const avatar = (t) => t.icon
  ? `<button type="button" class="avatar" data-do="photo" data-id="${esc(t.icon)}"
      aria-label="View ${esc(t.name)} team photo"><img src="${esc(image(t.icon))}" alt=""></button>`
  : ''
export const section = (name, content, aside = '') =>
  `<section><div class="row"><h2>${esc(name)}</h2>${aside}</div>${content}</section>`
export function directions(s) {
  const store = s.storeId && storeAt(s.customMapId, s.storeId)
  const destination = s.storeId ? store?.destination ?? s.name
    : s.placeId ? s.name : `${s.lat},${s.lng}`
  const params = new URLSearchParams({
    api: '1', destination, travelmode: 'walking',
  })
  if (s.placeId) params.set('destination_place_id', s.placeId)
  const link = `<a target="_blank" rel="noreferrer" href="https://www.google.com/maps/dir/?${esc(params)}">Map Directions</a>`
  return store?.note ? `<div><small class="warn">${esc(store.note)}</small>${link}</div>` : link
}
export function join() {
  return `<div class="join">
    <form id="join">
    <label>Player name
      <input id="name" name="name" autocomplete="off" autocapitalize="words" maxlength="22" required>
    </label>
    <label>Game PIN
      <input id="login-pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{1,32}" maxlength="32" autocomplete="current-password" required>
    </label>
    <button class="primary full">Sign in</button>
    <div class="form-error" role="alert"></div>
    </form>
  </div>`
}
const freeMissesLeft = (g, team) => Math.max(0, freeMissLimit(g) - team.misses)
export function teams(g) {
  const lobby = g.phase === 'lobby'
  const all = g.teams
    .filter((t) => lobby || g.players.some((p) => p.team === t.id))
    .map((t) => {
      const members = g.players.filter((p) => p.team === t.id)
      const mine = members.some((p) => p.id === g.me)
      const out = !lobby && (t.misses > freeMissLimit(g) || !members.some((p) => !p.out))
      const classes = [mine ? 'mine' : '', out ? 'team-out' : ''].filter(Boolean).join(' ')
      const misses = freeMissesLeft(g, t)
      const stats = `${t.eliminations} ${t.eliminations === 1 ? 'elimination' : 'eliminations'}, ${misses} ${misses === 1 ? 'miss' : 'misses'} left`
      const right = !lobby
        ? out ? `<div class="team-actions"><span class="dangertext">Out</span>${g.mod ? btn('restoreTeam', 'Un-eliminate', t.id, 'small') : ''}</div>`
          : g.mod && g.phase !== 'finished' ? btn('eliminateTeam', 'Eliminate', t.id, 'danger small') : ''
        : g.mod
          ? `<div class="team-actions">${btn('editTeam', 'Rename team', t.id, 'small flat')}${btn('removeTeam', 'Delete team', t.id, 'small flat dangertext')}</div>`
          : mine
          ? `<div class="team-actions">${btn('editTeam', 'Edit', t.id, 'small')}${btn('team', 'Leave', '', 'small')}</div>`
          : btn(
              'team',
              g.players.find((p) => p.id === g.me)?.team ? 'Switch' : 'Join',
              t.id,
              'small'
            )
      return `<article class="${classes}">
        <div class="row"><div class="identity">${avatar(t)}<div class="team-details">
          <div class="team-heading"><h3>${boldTeamName(t.name)}</h3>${lobby ? '' : `<small>${stats}</small>`}</div>
          <div class="members">${members.map((p) => `<span${p.out ? ' class="out"' : ''}>${playerName(p.name)}${p.id === g.me ? ' (you)' : ''}</span>`).join('') || '<small>Empty team</small>'}</div>
        </div></div>${right}</div>
        ${lobby && g.mod ? btn('icon', t.icon ? 'Change photo' : 'Team photo', t.id, 'flat small') : ''}</article>`
    })
    .join('')
  const waiting = g.players.filter((p) => !p.team)
  const roster = all || (lobby ? '<p>No teams yet.</p>' : '<p>No teams are playing.</p>')
  return (
    (lobby ? btn('editTeam', 'Add team', '', 'small') : '') + roster +
    (waiting.length
      ? section('Unassigned', '<p>' + waiting.map((p) => playerName(p.name)).join(', ') + '</p>')
      : '')
  )
}
const startForm = (g, tab) => `<form id="start-game" data-match="${esc(g.id)}">
  <div class="row">
    <label>Immunity (seconds)<input name="immunity" type="number" min="5" max="900" value="${g.settings.immunity}" required></label>
    <label>Free misses per team<input name="freeMisses" type="number" min="0" value="${freeMissLimit(g)}" required></label>
  </div>
  <div class="row">
    <button type="submit" class="primary">Start game</button>
    ${tab === 'Checkpoints' ? '' : btn('upcomingRoundSettings', 'Upcoming round defaults', '', 'small')}
  </div>
</form>`
function controls(g) {
  if (g.deadline) return `<div class="round-status-actions">${btn('pause', 'Pause', '', 'danger small')}${['immunity', 'live'].includes(g.phase) ? btn('endRound', g.phase === 'immunity' ? 'End immunity' : 'End round', '', 'small') : ''}</div>`
  if (g.phase === 'paused')
    return `<div class="actions">${btn('resume', 'Resume', '', 'primary')}${btn('reset', 'Reset game', '', 'danger')}${g.previous === 'live' ? btn('replace', 'Restart round', '', '', g.queue.length < roundPlan(g, g.round).count) : ''}</div>`
  if (g.phase === 'review') return btn('nav', 'Open queue', 'Queue', 'primary')
  return ''
}
function phaseMessage(g) {
  if (g.phase === 'paused') return mentionedText(g, g.reason ?? '')
  const messages = {
    immunity: 'Spread out with your team. No eliminations or penalties yet.',
    waiting: 'Waiting for the next checkpoints. The clock is stopped.',
    review: 'The moderator is reviewing submissions. Submissions are closed.',
  }
  return messages[g.phase] ?? ''
}
function playerRoundDetails(g, p, needsCheckIn, won) {
  const t = g.teams.find((x) => x.id === p?.team)
  const active = g.phase === 'live'
  if (!t) return ''
  const teamOut = !g.players.some((member) => member.team === t.id && !member.out)
  const teamState = won ? 'won' : teamOut ? 'was eliminated' : g.phase === 'lobby' ? 'has joined'
    : g.phase === 'finished' ? 'survived' : 'is still alive'
  const eliminatedBy = 'Eliminated by '
  const outReason = p.out?.startsWith(eliminatedBy)
    ? eliminatedBy + playerWithTeam(g, p.out.slice(eliminatedBy.length))
    : esc(p.out)
  const denied = !p.out && g.invalid && (active || g.phase === 'paused')
  const checkInReminder = needsCheckIn && !denied ? ' and needs to check in before the time runs out' : ''
  const messages = [`Your team (${teamName(t)}) ${teamState}${checkInReminder}.`]
  if (p.out) messages.push(outReason + '. Regroup at the meeting point.')
  else if (g.phase === 'lobby') messages.push('Waiting for the moderator to start.')
  else if (g.phase !== 'finished') {
    if (denied) {
      messages.push('Your last check-in photo was <span class="warn">denied</span>. Take a new photo and check in again' + (active ? '.' : ' when play resumes.'))
    } else if (g.checked != null && ['paused', 'live', 'review'].includes(g.phase)) {
      messages.push(g.checkApproved
        ? 'Check-in <span class="check-in-approved">approved</span>. Your team is safe from a checkpoint miss until the next round.'
        : 'Team check-in received at ' + when(g.checked) + (g.phase === 'review' && g.partial ? '.' : '. Awaiting moderator review.'))
    }
    const misses = freeMissesLeft(g, t)
    messages.push(misses === 1 ? 'You have one free miss.' : `You have ${misses || 'no'} free misses left.`)
  }
  return `<p class="player-round-team${!denied && needsCheckIn ? ' check-in-warning' : ''}" role="status">
    ${messages.join(' ')}
  </p>
  ${g.phase !== 'finished' && g.settings.meeting ? '<p>Meet at ' + mentionedText(g, g.settings.meeting) + '</p>' : ''}
  ${g.phase !== 'finished' && g.settings.boundary ? '<p>Stay within ' + mentionedText(g, g.settings.boundary) + '</p>' : ''}`
}
const photoPrompt = (g) => g.phase === 'live' && g.prompt
  ? '<p class="prompt">Photo prompt: ' + mentionedText(g, g.prompt) + '</p>' : ''
function playerCheckpoints(g, prompt) {
  const floors = customMap(g.customMapId)?.floors
  const checkpoints = floors ? [...g.checkpoints].sort((a, b) => floors.indexOf(a.floor) - floors.indexOf(b.floor)) : g.checkpoints
  const cards = checkpoints.map((x) => `<article class="checkpoint-card"${x.storeId ? ` data-store-floor="${esc(x.floor)}"` : ''}>
    ${checkpointPhoto(x)}<div class="checkpoint-details"><h3 class="checkpoint-name" title="${esc(x.name)}"${placeNameAttr(x)}>${checkpointLabel(x)}</h3>
    ${x.storeId ? `<div class="row">${directions(x)}${btn('locateStore', 'Show on map', x.storeId, 'small')}</div>` : directions(x)}</div>
    </article>`).join('')
  return `<section id="player-checkpoints"><h2>Checkpoints</h2>${prompt}
    ${cards || g.customMapId ? '<div id="live-checkpoint-map"></div>' : ''}
    ${cards && floors?.length > 1 ? `<div class="floor-filter"><h3>Live checkpoints</h3>
      <label class="checkbox"><input type="checkbox">This floor only</label></div>
      <p class="floor-empty" hidden>No live checkpoints on this floor.</p>` : ''}
    ${cards || '<p>No active checkpoints.</p>'}</section>`
}
const titles = {
  live: 'In play',
  immunity: 'Immunity',
  paused: 'Paused',
  review: 'In review',
  waiting: 'Waiting',
  finished: 'Game over',
  lobby: 'Setting Up',
}
function roundResult(g) {
  const win = g.teams.filter((t) => g.result.winners.includes(t.id))
  return `<div class="center result"><h3${win.length ? ' class="name-line"' : ''}>${win.length ? win.map((t) => avatar(t) + boldTeamName(t.name)).join(' & ') + (win.length > 1 ? ' share the win' : ' wins') : 'Draw'}</h3><p>${esc(g.result.reason)}</p>
    ${g.settings.meeting ? '<p>Meet at ' + mentionedText(g, g.settings.meeting) + '</p>' : ''}
    ${g.mod ? btn('reset', 'Rematch or reset', '', 'primary') : ''}</div>`
}
function survivingTeams(g) {
  const activeTeams = new Set(g.players.filter((p) => !p.out).map((p) => p.team))
  return g.teams.filter((t) => t.misses <= freeMissLimit(g) && activeTeams.has(t.id))
}
function pinnedStatus(g, ownTeam) {
  return g.pinnedMessage ? `<div class="chat-message pinned-message${chatAlignment(g.pinnedMessage, ownTeam)}" role="group" aria-label="Pinned message">
      ${chatMessage(g.pinnedMessage, g.mod, true)}</div>` : ''
}
function roundStatus(g, tab, count, prompt = '') {
  const hasRound = g.round > 0
  const round = g.phase === 'waiting' ? g.round + 1 : g.round
  const title = hasRound ? 'Round ' + round : titles[g.phase === 'paused' ? g.previous : g.phase]
  const message = phaseMessage(g)
  const player = g.mod ? null : g.players.find((p) => p.id === g.me)
  const scoringPhase = g.phase === 'live' || (g.phase === 'review' && !g.partial && g.checked != null)
  const awaitingApproval = scoringPhase && player?.team && !player.out && !g.checkApproved
  const won = g.phase === 'finished' && player?.team && !player.out && g.result?.winners.includes(player.team)
  return `<aside class="round-status${player?.out ? ' player-eliminated' : won ? ' player-won' : awaitingApproval ? ' check-in-needed' : ''}" aria-label="Round status">
    ${player?.out ? '<p class="outcome-banner" role="status">You’re eliminated</p>'
      : won ? '<p class="outcome-banner" role="status">You win!</p>' : ''}
    <div class="row round-status-header">
      <div class="round-status-summary">
        <div class="round-status-title"><h2>${title}</h2>
          ${count ? `<small>${count}</small>` : ''}</div>
        ${g.mod && g.deadline ? controls(g) : ''}
      </div>
      ${g.deadline || g.phase === 'paused' ? '<strong id="clock"></strong>' : ''}
    </div>
    ${message ? `<p class="round-phase-message">${message}</p>` : ''}
    ${pinnedStatus(g, player?.team)}
    ${g.phase === 'finished' ? roundResult(g) : ''}
    ${g.mod ? moderatorRoundDetails(g, tab) : playerRoundDetails(g, player, awaitingApproval && g.checked == null, won)}
    ${prompt}
  </aside>`
}
function moderatorRoundDetails(g, tab) {
  const hasNext = g.phase !== 'finished'
  const required = roundPlan(g).count
  const count = Math.min(g.queue.length, required)
  const incomplete = count < required
  const note = !count ? 'No checkpoints queued for the next round.'
    : incomplete ? `Next round’s checkpoints are incomplete: ${count} of ${required} queued.`
      : 'Next round ready'
  const showControls = g.phase === 'paused' ||
    (g.phase === 'review' && tab !== 'Queue')
  return `${g.phase === 'lobby' ? startForm(g, tab) : showControls ? controls(g) : ''}
    ${g.checkpoints.length ? `<div class="round-checkpoints">
      <h3>Current round checkpoints</h3>
      <ul>${g.checkpoints.map((checkpoint) => `<li class="row">
        <span class="checkpoint-name" title="${esc(checkpoint.name)}"${placeNameAttr(checkpoint)}>${checkpointLabel(checkpoint)}</span>
        ${directions(checkpoint)}
      </li>`).join('')}</ul>
    </div>` : ''}
    ${hasNext ? `<div class="row round-readiness">
      <span class="${incomplete ? 'warn' : ''}">${note}</span>
    </div>` : ''}`
}
const canReviewCheck = (g, check) =>
  check != null && check.turn === g.turn && !check.invalid && !check.approved &&
  (g.phase === 'live' || (g.phase === 'paused' && g.previous === 'live') || (g.phase === 'review' && !g.partial))

function submissionQueue(g) {
  const claims = new Map(g.claims.map((c) => [c.photo, c]))
  const checks = new Map(g.checks.map((c) => [c.photo, c]))
  const firstPending = g.claims.find((c) => c.status === 'pending')
  const cards = g.photos.map((photo) => {
    const claim = claims.get(photo.id)
    const check = checks.get(photo.id)
    const pendingCheck = canReviewCheck(g, check)
    if (claim?.status !== 'pending' && !pendingCheck) return ''

    let title, details
    let actions = ''
    if (claim) {
      title = person(g, claim.player) + ' requested elimination of ' + eliminationTarget(g, claim)
      details = 'Elimination · ' + esc(claim.status)
      if (claim === firstPending) {
        actions = `<div class="actions">${btn('approve', 'Approve', claim.id, 'primary')}${btn('reject', 'Reject', claim.id)}</div>`
      }
    } else if (check) {
      const team = g.teams.find((t) => t.id === check.team)
      const submitter = person(g, check.player)
      title = (team ? teamName(team) : submitter || 'Unknown team') + ' checked in'
      const landmark = check.checkpointName
      details = [
        team && submitter ? 'Check-in by ' + submitter : 'Check-in',
        checkpointName(landmark, check.placeId, check.floor),
      ].filter(Boolean).join(' · ')
      if (pendingCheck) {
        actions = `<div class="actions">${btn('approveCheck', 'Approve', photo.id, 'primary')}${btn('denyCheck', 'Deny', photo.id, 'dangertext')}</div>`
      }
    }

    const submission = claim || check
    const meta = [details, claim && photo.round ? 'Round ' + photo.round : '', submission ? when(submission.time) : '']
      .filter(Boolean).join(' · ')
    return `<article><h3 class="name-line">${title}</h3>
      ${meta ? `<p>${meta}</p>` : ''}
      <img class="preview" loading="lazy" src="${image(photo.id)}" alt="${claim ? 'Elimination' : 'Check-in'} photo">
      ${actions}</article>`
  }).join('')
  return '<h1>Queue</h1>' + cards
}
function chatPin(id, pinned) {
  const action = pinned ? 'unpinChat' : 'pinChat'
  const label = pinned ? 'Unpin message' : 'Pin message'
  return `<button type="button" class="chat-pin" data-do="${action}" data-id="${esc(id)}" aria-label="${label}" title="${label}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8 3h8v6l3 4v1H5v-1l3-4z" fill="${pinned ? 'currentColor' : 'none'}"/><path d="M12 14v7"/>
  </svg></button>`
}
function chatMessage(entry, moderator = false, pinned = false) {
  const avatar = entry.icon ? teamIcon(entry.icon) : esc(Array.from(entry.name)[0]?.toUpperCase())
  return `<span class="chat-avatar" aria-hidden="true">${avatar}</span>
    <div class="chat-bubble">${playerName(entry.name)} ${esc(entry.message)}</div>
    ${moderator ? chatPin(entry.id, pinned) : ''}`
}
function chatAlignment(entry, ownTeam) {
  return ownTeam && entry.team === ownTeam ? ' own-chat-message' : ''
}
function eventCards(events, { moderator = false, ownTeam = null, pinnedId = null } = {}) {
  return events.map((entry) => {
    if (entry.kind === 'gameStart' || entry.kind === 'immunityStart' || entry.kind === 'gameResult') {
      return `<li class="feed-result"><strong>${eventMessage(entry)}</strong></li>`
    }
    if (entry.kind === 'roundStart') {
      const checkpoints = entry.checkpoints.map((checkpoint) =>
        `<li class="checkpoint-name" title="${esc(checkpoint.name)}"${placeNameAttr(checkpoint)} data-defer-place-name>${checkpointLabel(checkpoint)}</li>`).join('')
      return `<li class="feed-result feed-round"><strong>${esc(entry.message)}</strong>
        <ul aria-label="Round checkpoints">${checkpoints}</ul>
        ${moderator ? '' : btn('nav', 'View checkpoints', 'Checkpoints', 'primary small')}</li>`
    }
    if (entry.kind === 'chat') {
      const pinned = entry.id === pinnedId
      return `<li class="chat-message${pinned ? ' pinned-message' : ''}${chatAlignment(entry, ownTeam)}">${chatMessage(entry, moderator && !entry.archived, pinned)}</li>`
    }
    const checkpoint = entry.checkpoint ? ' at ' + checkpointName(entry.checkpoint, entry.placeId, entry.floor) + '.' : ''
    const message = `<span class="feed-card-message">${eventMessage(entry)}${checkpoint}</span>`
    const time = entry.time != null ? '<small>' + when(entry.time) + '</small>' : ''
    return `<li>${entry.photo
      ? `<button type="button" class="feed-card" data-do="photo" data-id="${esc(entry.photo)}">
        ${message}<span class="feed-card-footer"><span class="feed-card-action">View photo →</span>${time}</span></button>`
      : `<div class="feed-card"><span class="feed-card-heading">${message}${time}</span></div>`}</li>`
  }).join('')
}
function chatComposer(g) {
  return `<form id="feed-chat" data-match="${esc(g.id)}">
    <input name="message" aria-label="Chat message" placeholder="Message everyone" maxlength="${g.chatCharacterLimit ?? 300}" autocomplete="off" required>
    <button type="submit" class="primary"${g.chatAvailableAt > g.now ? ' disabled' : ''}>Send</button>
  </form>`
}
function chatFilter(hideChat) {
  return `<button type="button" data-do="filterChat" class="small${hideChat ? ' show-chat' : ''}">${hideChat ? 'Show chat' : 'Hide chat'}</button>`
}
function teamTools(list, count, chatControl = '', chooseTeam = false) {
  return `<div class="game-header-tools"><button type="button" data-do="viewTeams" aria-haspopup="dialog" class="view-teams${chooseTeam ? ' primary' : ''}">
    <span class="teams-left"><span>${count}</span><span class="teams-left-icons" aria-hidden="true">${list.map((team) => teamIcon(team.icon)).join('')}</span></span>
    <small>${chooseTeam ? 'Choose a team' : 'View teams'} →</small></button>${chatControl}</div>`
}
function unassignedStatus(g, tools) {
  const message = g.phase === 'lobby' ? 'Join or create a team before the match starts.'
    : g.phase === 'finished' ? 'You can join a team in the next lobby.'
      : 'You’re spectating this match. You can join a team in the next lobby.'
  return `<aside class="round-status team-required" aria-label="Team status">
    <div class="team-required-message"><h2>You’re not on a team</h2><p>${message}</p></div>
    ${tools}
    ${pinnedStatus(g)}
    ${g.phase === 'finished' ? roundResult(g) : ''}
  </aside>`
}
function gameHeader(status, tools) {
  return `<div class="game-feed-header">${status}${tools}</div>`
}
export const feedPageSize = 50
const visibleFeed = (g, hideChat) => (g.feed ?? []).filter((entry) => !hideChat || entry.kind !== 'chat')
const feedItemId = (entry) => entry.id ?? entry.photo
export function newFeedItemIds(previous, current, hideChat) {
  const known = new Set((previous.feed ?? []).map(feedItemId))
  const added = new Set()
  for (const entry of visibleFeed(current, hideChat)) {
    const id = feedItemId(entry)
    if (!entry.archived && id && !known.has(id)) added.add(id)
  }
  const pin = current.pinnedMessage?.id
  if (pin && pin !== previous.pinnedMessage?.id) added.add(pin)
  return added
}
function eventFeed(g, hideChat, limit, ownTeam) {
  const entries = visibleFeed(g, hideChat)
  const rows = eventCards(entries.slice(0, limit).reverse(), { moderator: g.mod, ownTeam, pinnedId: g.pinnedMessage?.id })
  const older = entries.length > limit ? `<li class="feed-older">${btn('olderFeed', 'Show older entries', '', 'small')}</li>` : ''
  return `<section class="event-feed">
    ${rows ? `<ol tabindex="0" aria-label="Feed" data-match="${esc(g.id)}">${older}${rows}</ol>` : ''}
  </section>`
}
function admin(g) {
  const feedOptions = [
    ['eliminations', 'Eliminations only'],
    ['checkIns', 'Check-ins only'],
    ['both', 'Eliminations and check-ins'],
    ['off', 'Chat only'],
  ].map(([mode, label]) =>
    `<option value="${mode}" ${mode === g.feedMode ? 'selected' : ''}>${label}</option>`
  ).join('')
  return (
    section(
      'Players',
      '<div class="line">Moderator</div>' +
        g.players
          .map(
            (p) =>
              `<div class="row line">${playerName(p.name)}${g.phase === 'lobby' ? btn('removePlayer', 'Delete', p.id, 'small flat dangertext') : ''}</div>`
          )
          .join('')
    ) +
    section(
      'Game controls',
      btn('share', 'Invite players') + ' ' + btn('setLoginPin', 'Change Game PIN') +
      (g.realtime === false ? ' ' + btn('cloudflareUsage', 'Cloudflare usage') : '') +
      (['finished', 'paused'].includes(g.phase) ? '' : ' ' + btn('reset', 'Reset game', '', 'danger')) +
      `<p class="${g.used >= 80000000 ? 'warn' : ''}">${(g.used / 1e6).toFixed(1)} of 100 MB used this game</p>` +
      `<form id="event-feed-settings" class="row space">
        <label>Game events in feed<select name="mode">${feedOptions}</select></label>
        <button type="submit">Save feed</button>
      </form>`
    )
  )
}
function eventHistory(g) {
  const games = (g.history ?? []).map((game) => {
    const label = game.current ? 'Current game' : game.finished ? 'Finished game' : 'Ended early'
    const rows = eventCards(game.events ?? [])
    return section(label + ' · ' + new Date(game.started).toLocaleString(),
      rows ? '<ul class="history-events">' + rows + '</ul>' : '<p>No events recorded.</p>')
  }).join('')
  return `<div class="row"><h1>Event history</h1>
    ${g.mod ? btn('clearGameData', 'Delete all data', '', 'danger small') : ''}</div>
    ${games || '<p>No games recorded yet.</p>'}`
}
function navigation(g, tab, unreadCount, count) {
  const pages = g.mod ? ['Queue', 'Checkpoints', 'Game', 'History'] : ['Game', 'Checkpoints']
  return `<nav>${pages.map((name) => {
    const label = name === 'Queue' ? `<span>Feed</span><span>Queue${count ? ' (' + count + ')' : ''}</span>` : name
    const active = name === tab
    const unread = !g.mod && name === 'Game' && !active && unreadCount > 0
    const badge = unread ? `<span class="unread-count">${unreadCount}</span>` : ''
    const description = unread ? ` aria-label="Game, ${unreadCount} unread ${unreadCount === 1 ? 'update' : 'updates'}"` : ''
    return `<button type="button" data-do="nav" data-id="${name}"${active ? ' class="selected" aria-current="page"' : ''}${description}>${label}${badge}</button>`
  }).join('')}</nav>`
}
export function render(g, tab, unreadCount = 0, hideChat = false, feedLimit = feedPageSize) {
  if (!g.me && !g.mod) return join()
  const pending = g.mod ? g.claims.filter((c) => c.status === 'pending').length + g.checks.filter((c) => canReviewCheck(g, c)).length : 0
  const nav = navigation(g, tab, unreadCount, pending)
  const lobby = g.phase === 'lobby'
  const listedTeams = lobby ? g.teams : survivingTeams(g)
  const count = `${listedTeams.length} ${listedTeams.length === 1 ? 'team' : 'teams'}${lobby ? '' : ' left'}`
  if (!g.mod) {
    const fullFeed = tab === 'Game'
    const player = g.players.find((p) => p.id === g.me)
    const assigned = player?.team && g.teams.some((team) => team.id === player.team)
    const playing = assigned && !player.out
    const prompt = playing ? photoPrompt(g) : ''
    const targets = g.phase === 'live' ? gamePhotoTargets(g) : null
    const upload = targets ? btn('gamePhoto', 'Upload photo', '', 'primary full game-photo-button',
      !playing || (!targets.check.length && !targets.eliminate.length)) : ''
    const tools = fullFeed || !assigned
      ? teamTools(listedTeams, count, fullFeed ? chatFilter(hideChat) : '', !assigned && lobby)
      : ''
    const status = assigned ? roundStatus(g, tab, fullFeed ? '' : count, fullFeed ? prompt : '') : unassignedStatus(g, tools)
    const header = fullFeed ? gameHeader(status, assigned ? tools : '') : status
    const page = fullFeed ? eventFeed(g, hideChat, feedLimit, player?.team) : playerCheckpoints(g, prompt)
    const composer = fullFeed ? chatComposer(g) : ''
    return `<div class="game${fullFeed ? ' game-feed-page' : ''}">${header}${page}<div class="game-dock">${composer}${upload}${nav}</div></div>`
  }
  if (tab === 'Queue') {
    const status = roundStatus(g, tab, '')
    if (pending) return `<div class="game">${status}${teamTools(listedTeams, count)}${nav}${submissionQueue(g)}</div>`
    const header = gameHeader(status, teamTools(listedTeams, count, chatFilter(hideChat)))
    return `<div class="game game-feed-page">${header}${eventFeed(g, hideChat, feedLimit)}<div class="game-dock">
        <p class="queue-empty">Queue is empty</p>${chatComposer(g)}${nav}</div></div>`
  }
  const gameTab = tab === 'Game'
  const status = roundStatus(g, tab, gameTab ? '' : count)
  const header = gameTab ? gameHeader(status, teamTools(listedTeams, count)) : status
  const body =
    tab === 'History' ? eventHistory(g)
        : tab === 'Checkpoints' ? '<div id="checkpoints"></div>'
          : (lobby ? `<h1>Game setup</h1><p>${g.players.length} players</p>`
            : g.phase === 'finished' ? '' : '<h1>Game</h1>' + photoPrompt(g)) + admin(g)
  return `<div class="game">${header}${nav}
  ${body}</div>`
}
