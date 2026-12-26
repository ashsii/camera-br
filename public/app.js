import { btn, esc, feedPageSize, newFeedItemIds, image, eventMessage, gamePhotoTargets, placeNameAttr, playerName, playerWithTeam, render, checkpointLabel, checkpointPhoto, checkpointTitle, teamName, teams, when } from './views.js'
import { renderCheckpoints, liveCheckpoints, findCheckpoints, findMalls, clearCheckpointResults, showPlaceNames, showPlacePhotos, selectFloor, resultFloor } from './maps.js'
import { compress, getJSON } from './media.js'
import { roundPlan } from './rounds.js'
import { customMaps } from './custom-maps.js'
import { locateStore } from './indoor.js'

const $ = (s) => document.querySelector(s)
const app = $('#app'),
  modal = $('#modal'),
  gamePhotoFile = $('#game-photo-file'),
  identity = $('#identity'),
  signOutButton = $('[data-do=signOut]')
const launch = location.hash.slice(1)
if (launch) history.replaceState(null, '', location.pathname)
let g,
  tab = 'Game',
  timer,
  skew = 0,
  polling = false,
  events,
  socket,
  socketRetries = 0,
  socketRetryAt = 0,
  changesPending = false,
  failures = 0,
  busy = false,
  cutoff = 0
let toastTimer,
  photoUrl,
  photo,
  captureState,
  modalState,
  chatAttempt,
  submitHandler
let chatDraft = ''
const unreadGameItems = new Set()
let hideChat = sessionStorage.getItem('hideFeedChat') === 'true'
let chatCooldownTimer
let feedLimit = feedPageSize
function toast(message, sticky = false) {
  const node = $('#toast')
  node.hidden = false
  node.style.pointerEvents = sticky ? 'auto' : 'none'
  if (typeof message === 'string') node.textContent = message
  else node.innerHTML = eventMessage(message)
  clearTimeout(toastTimer)
  if (!sticky) toastTimer = setTimeout(() => (node.hidden = true), 3600)
}
$('#toast').onclick = () => ($('#toast').hidden = true)
function error(e) {
  const text = e.status
    ? e.message
    : e.name === 'TimeoutError' || e instanceof TypeError
      ? 'Connection failed. Retry when connected.'
      : e.message
  if (e.status === 409 || e.status === 401) {
    close()
    setTimeout(refresh, 0)
  }
  const target = modal.open ? $('#modal .form-error') : $('#join .form-error')
  if (target) target.textContent = text
  else toast(text)
}
let backdropPress = false
function close() {
  backdropPress = false
  modal.close()
  if (photoUrl) URL.revokeObjectURL(photoUrl)
  photoUrl = null
  photo = null
  modal.classList.remove('game-photo-dialog', 'elimination-notice')
  submitHandler = null
  modal.innerHTML = ''
}
function show(title, html, handler, label = 'Save') {
  close()
  modalState = g
  modal.innerHTML = `<div class="row"><h2 id="dialog-title">${esc(title)}</h2>
    ${btn('close', 'Close', '', 'flat')}</div>
    <form id="dialog-form">${html}<div class="form-error" role="alert"></div>
    ${handler ? '<button class="primary full" id="confirm">' + esc(label) + '</button>' : ''}</form>`
  submitHandler = handler
  modal.showModal()
}
modal.addEventListener('cancel', (e) => {
  e.preventDefault()
  if (!busy) close()
})
function onBackdrop(event) {
  if (event.target !== modal) return false
  const { left, right, top, bottom } = modal.getBoundingClientRect()
  return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom
}
modal.addEventListener('pointerdown', (event) => {
  backdropPress = onBackdrop(event)
})
modal.addEventListener('click', (event) => {
  if (!busy && backdropPress && onBackdrop(event)) close()
  backdropPress = false
})
function decide(title, message, a, label = 'Confirm') {
  show(
    title,
    '<p>' + esc(message) + '</p>',
    async () => {
      await send(a)
      close()
    },
    label
  )
}
function field(label, name, value = '', type = 'text', extra = '') {
  return `<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`
}
function qr(url, note) {
  const qrCode = qrcode(0, 'M')
  qrCode.addData(url)
  qrCode.make()
  show(
    'Scan to join',
    `<p>${esc(note)}</p><div class="qr">${qrCode.createSvgTag(5, 20)}</div>
    <input aria-label="Link" id="link" readonly value="${esc(url)}">${btn('copy', 'Copy link', '', 'full')}`
  )
  $('#link').onclick = (e) => e.target.select()
}
const id = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('')
function showPhotoPreview(blob) {
  photo = blob
  if (photoUrl) URL.revokeObjectURL(photoUrl)
  const preview = $('#preview')
  preview.src = photoUrl = URL.createObjectURL(blob)
  preview.hidden = false
}
gamePhotoFile.addEventListener('change', () => {
  const file = gamePhotoFile.files[0]
  const state = captureState
  gamePhotoFile.value = ''
  if (!file) return
  run(async () => {
    const blob = await compress(file)
    if (g.phase !== 'live' || g.id !== state.id || g.turn !== state.turn || g.me !== state.me) {
      throw Error('That round ended. Take a new photo in the current round.')
    }
    gamePhotoForm(blob)
  })
})
function gamePhotoForm(blob) {
  const { check, eliminate } = gamePhotoTargets(g)
  if (!check.length && !eliminate.length) return

  const turn = g.turn
  const requests = new Map()
  show('Upload photo',
    `<img id="preview" class="game-photo-preview" alt="Selected photo" hidden>
    <fieldset class="game-photo-fields">
      <div class="photo-kind" role="radiogroup" aria-label="Photo type">
        <label><input type="radio" name="kind" value="check" ${check.length ? 'checked' : 'disabled'}><span>Check in</span></label>
        <label><input type="radio" name="kind" value="eliminate" ${!eliminate.length ? 'disabled' : check.length ? '' : 'checked'}><span>Eliminate</span></label>
      </div>
      <fieldset class="photo-target" data-photo-target="check">
        <label>Checkpoint<select required name="target">
          <option value="">Choose a checkpoint</option>${check.map((o) => `<option value="${esc(o.id)}"${placeNameAttr(o)}>${checkpointLabel(o)}</option>`).join('')}
        </select></label>
      </fieldset>
      <fieldset class="photo-target" data-photo-target="eliminate">
        <legend>Opposing team</legend>
        <div class="photo-teams">
          ${eliminate.map((team) => {
            const members = g.players.filter((player) => player.team === team.id && !player.out)
              .map((player) => playerName(player.name))
            return `<label class="photo-team">
              <input type="radio" name="target" value="${esc(team.id)}" required>
              <span class="photo-team-text">${[teamName(team), ...members].join(' ')}</span>
            </label>`
          }).join('')}
        </div>
      </fieldset>
    </fieldset>`,
    async ({ kind, target }) => {
      const key = `${kind}:${target}`
      if (!requests.has(key)) requests.set(key, id())
      fields.disabled = true
      try {
        const result = await send({ action: kind, id: target, request: requests.get(key), turn }, blob)
        if (result.receipt) {
          close()
          toast(kind === 'eliminate' ? 'Received · Pending review' : 'Photo received')
        }
      } finally {
        fields.disabled = false
      }
    },
    'Upload photo'
  )
  modal.classList.add('game-photo-dialog')
  const fields = $('.game-photo-fields')
  const targets = fields.querySelectorAll('[data-photo-target]')
  const confirm = $('#confirm')
  const update = () => {
    const kind = fields.querySelector('[name="kind"]:checked').value
    for (const target of targets) {
      target.hidden = target.disabled = target.dataset.photoTarget !== kind
    }
    confirm.disabled = !fields.querySelector('select:enabled, [name="target"]:enabled:checked')?.value
  }
  fields.addEventListener('change', (e) => {
    $('#modal .form-error').textContent = ''
    update()
  })
  showPhotoPreview(blob)
  showPlaceNames(modal, g.mapsKey)
  update()
}
function teamPhotoForm(team, review) {
  const teamInfo = g.teams.find((t) => t.id === team)
  let request
  show(
    'Team photo',
    `<p>${review ? esc(review.note) + ' · ' + review.members.map(playerName).join(', ') : 'Confirm everyone in the photo agrees.'}</p>
    <label class="pick">Take photo<input type="file" accept="image/*" capture="environment"></label>
    <label class="pick alternate">Choose a photo<input type="file" accept="image/*"></label>
    <img ${review?.icon ? `src="${image(review.icon)}"` : 'hidden'} id="preview" alt="Photo preview" class="preview"><small id="file-status"></small>`,
    async () => {
      if (!photo && review?.icon) {
        await review.confirm(review.icon)
        return
      }
      if (!photo) throw Error('Take a photo first.')
      request ??= id()
      const result = await send({ action: 'icon', team, request, turn: modalState.turn }, photo)
      if (result.receipt) {
        if (review) await review.confirm(result.receipt)
        else {
          close()
          toast('Photo received')
        }
      }
    },
    review?.label ?? (review?.icon ? 'Confirm photo' : review ? 'Save photo' : 'Send photo')
  )
  if (teamInfo) {
    const title = $('#dialog-title')
    title.classList.add('name-line')
    title.innerHTML = teamName(teamInfo) + (review ? ' group photo' : ' photo')
  }
  $('#confirm').disabled = !review?.icon
  bindTeamPhotoInputs(review?.icon, () => {
    request = null
    $('#confirm').disabled = !photo && $('#preview').hidden
  })
}
function bindTeamPhotoInputs(previous, update) {
  let selection = 0
  const preview = $('#preview')
  const status = $('#file-status')
  for (const input of modal.querySelectorAll('input[type=file]'))
    input.onchange = async () => {
      const file = input.files[0]
      if (!file) return
      input.value = ''
      const stamp = ++selection
      photo = null
      status.textContent = 'Resizing…'
      preview.hidden = true
      $('#modal .form-error').textContent = ''
      update()
      try {
        const result = await compress(file, true)
        if (stamp !== selection || !input.isConnected) return
        showPhotoPreview(result)
        status.textContent = Math.ceil(photo.size / 1000) + ' kB · Ready'
      } catch (e) {
        if (stamp !== selection || !input.isConnected) return
        if (previous) {
          preview.src = image(previous)
          preview.hidden = false
        }
        status.textContent = ''
        error(e)
      }
      update()
    }
}
async function startGame(setup, confirmed = new Map()) {
  const teams = g.teams.filter((team) => g.players.some((player) => player.team === team.id))
  const remaining = teams.filter((team) => !team.icon || confirmed.get(team.id) !== team.icon)
  const [team] = remaining
  if (!team) {
    await send({ action: 'start', ...setup, photos: teams.map((team) => team.icon) })
    return
  }

  const members = g.players.filter((player) => player.team === team.id).map((player) => player.name)
  teamPhotoForm(team.id, {
    note: `Team ${teams.indexOf(team) + 1} of ${teams.length}`,
    members,
    icon: team.icon,
    label: remaining.length === 1 ? 'Start game' : undefined,
    async confirm(photoId) {
      confirmed.set(team.id, photoId)
      close()
      await startGame(setup, confirmed)
    },
  })
}
function checkpointForm(point) {
  const placeId = point?.placeId
  if (!placeId) return
  show(
    'Queue a checkpoint',
    `<div class="checkpoint-card">${checkpointPhoto(point)}<div class="checkpoint-details">
      <h3${placeNameAttr(point)}>${esc(checkpointTitle(point.name || 'Google Maps landmark', point.floor))}</h3>
      <p>${esc(point.address)}</p>
    </div></div>`,
    async () => {
      await send({ action: 'queueCheckpoint', placeId, mallPlaceId: modalState.mallPlaceId, floor: point.floor || undefined })
      close()
      toast('Checkpoint added to the queue')
    },
    'Add to queue'
  )
  if (!point.name) showPlaceNames(modal, g.mapsKey)
  showPlacePhotos(modal, g.mapsKey)
}
document.addEventListener('newcheckpoint', (e) => checkpointForm(e.detail))
function showTeams() {
  show('Teams', `<div id="team-roster">${teams(g)}</div>`)
}
function teamForm(team) {
  const t = g.teams.find((x) => x.id === team)
  show(
    t ? 'Rename team' : 'Add team',
    field('Team name', 'name', t?.name, 'text', 'required maxlength="28"'),
    async (d) => {
      await send({ action: 'saveTeam', team, name: d.name })
      showTeams()
    }
  )
}
function setTab(name) {
  if (name === 'Game') unreadGameItems.clear()
  if (tab !== name) window.scrollTo(0, 0)
  tab = name
  paint()
}
async function searchCheckpoints(options) {
  toast('Searching this area…', true)
  let count
  try {
    count = await findCheckpoints(options)
  } finally {
    $('#toast').hidden = true
  }
  if (!count) toast('No matching places in the visible area.')
}
async function action(act, value) {
  switch (act) {
    case 'close':
      close()
      break
    case 'share':
      qr(
        g.joinUrl,
        'Open this link on a player’s phone.' +
          (location.protocol === 'http:' ? ' Use the same Wi-Fi as the host.' : '')
      )
      break
    case 'copy':
      $('#link').select()
      if (navigator.clipboard) await navigator.clipboard.writeText($('#link').value)
      else if (!document.execCommand('copy')) throw Error('Select and copy the link above.')
      $('[data-do=copy]').textContent = 'Copied'
      break
    case 'signOut':
      await send({ action: 'signOut' })
      break
    case 'cloudflareUsage':
      show(
        'Cloudflare account usage',
        field('Owner PIN', 'key', '', 'password', 'inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" required'),
        async ({ key }) => {
          const usage = await getJSON('/api/cloudflare-usage', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + key },
          })
          const requests = new Intl.NumberFormat().format(usage.requests)
          const storage = usage.storedBytes == null ? 'Not reported yet'
            : new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(usage.storedBytes / 1_000_000) + ' MB'
          const hour = usage.storageHour ? ' · ' + new Date(usage.storageHour).toLocaleString() : ''
          show('Cloudflare account usage', `<p><b>Workers requests today (UTC):</b> ${esc(requests)}</p>
            <p><b>Durable Objects storage:</b> ${esc(storage + hour)}</p>
            <small>Latest reported storage hour. Cloudflare analytics can lag.</small>`)
        },
        'Show usage'
      )
      break
    case 'setLoginPin':
      show(
        'Change Game PIN',
        field('New Game PIN', 'pin', '', 'password', 'inputmode="numeric" pattern="[0-9]{1,32}" maxlength="32" autocomplete="new-password" required'),
        async (data) => {
          await send({ action: 'setLoginPin', pin: data.pin })
          close()
          toast('Game PIN changed')
        },
        'Save PIN'
      )
      break
    case 'nav':
      setTab(value)
      break
    case 'viewTeams':
      showTeams()
      break
    case 'eliminateTeam':
    case 'restoreTeam': {
      const team = g.teams.find((entry) => entry.id === value)
      if (!team) break
      const restore = act === 'restoreTeam'
      show(
        restore ? 'Un-eliminate team' : 'Eliminate team',
        restore ? `<p>Return ${teamName(team)} to play?</p>`
          : `<p>Remove ${teamName(team)} from play and deny its pending submissions?</p>`,
        async () => {
          await send({ action: act, id: value })
          showTeams()
        },
        restore ? 'Un-eliminate' : 'Eliminate'
      )
      break
    }
    case 'pinChat':
    case 'unpinChat':
      await send({ action: 'pinChat', id: act === 'pinChat' ? value : null })
      break
    case 'filterChat':
      hideChat = !hideChat
      sessionStorage.setItem('hideFeedChat', String(hideChat))
      paint()
      app.querySelector('[data-do="filterChat"]')?.focus({ preventScroll: true })
      break
    case 'olderFeed': {
      const scroller = document.scrollingElement
      const previousHeight = scroller.scrollHeight
      const previousTop = scroller.scrollTop
      feedLimit += feedPageSize
      paint()
      scroller.scrollTop = previousTop + scroller.scrollHeight - previousHeight
      const focus = app.querySelector('[data-do="olderFeed"]') ?? app.querySelector('.event-feed ol')
      focus?.focus({ preventScroll: true })
      break
    }
    case 'team':
      await send({ action: 'team', team: value || null })
      break
    case 'editTeam':
      teamForm(value)
      break
    case 'gamePhoto':
      captureState = g
      gamePhotoFile.click()
      break
    case 'icon':
      teamPhotoForm(value)
      break
    case 'photo':
      show('Photo', `<img src="${image(value)}" alt="Game photo" class="preview">`)
      break
    case 'chooseCustomMap':
      show('Choose a custom map', customMaps.map((map) => {
        const area = map.floors.length === 1 ? map.plans[map.defaultFloor].title : map.floors.length + ' floors'
        return `<button type="button" class="choice map-choice" data-do="selectCustomMap" data-id="${esc(map.id)}"
          aria-pressed="${g.customMapId === map.id}">
          ${esc(map.name)}<small>${esc(area)} · ${map.stores.length} locations</small>
        </button>`
      }).join('') + '<small>All custom maps work without a Google Maps key.</small>')
      break
    case 'selectCustomMap':
      await send({ action: 'setMallMode', customMapId: value })
      close()
      break
    case 'locateStore':
      locateStore(value)
      break
    case 'queueStore':
      await send({ action: 'queueCheckpoint', storeId: value })
      toast('Checkpoint added to the queue')
      break
    case 'chooseMall':
      show('Choose a shopping mall',
        field('Mall name', 'query', '', 'search', 'required maxlength="160"'),
        async ({ query }) => {
          if (!query.trim()) throw Error('Enter a mall name.')
          const malls = await findMalls(query.trim())
          if (!malls.length) throw Error('No shopping malls with map bounds found.')
          show('Select a mall',
            malls.map((mall) => btn('selectMall', mall.name, mall.id, 'choice')).join(''))
        },
        'Search'
      )
      break
    case 'selectMall':
    case 'clearMall':
      await send({ action: 'setMallMode', placeId: act === 'selectMall' ? value : null })
      close()
      break
    case 'mallFloor':
      selectFloor(value)
      break
    case 'browsePlaces':
      await searchCheckpoints({})
      break
    case 'drawCheckpoints':
      await searchCheckpoints({ random: true })
      break
    case 'clearCheckpointResults':
      clearCheckpointResults()
      break
    case 'queueResult':
      await send({ action: 'queueCheckpoint', placeId: value, mallPlaceId: g.mallPlaceId, floor: resultFloor(value) })
      toast('Checkpoint added to the queue')
      break
    case 'upcomingRoundSettings': {
      const minutes = Number((g.settings.seconds / 60).toFixed(4))
      show(
        'Upcoming round defaults',
        `<div class="upcoming-round-fields">
          <label>Time after everyone is checked in (seconds)
            <input name="allCheckedInSeconds" type="number" min="0" max="1800" value="${g.allCheckedInSeconds}" aria-describedby="all-checked-in-help" required>
            <small id="all-checked-in-help">Use 0 to keep the original timer.</small>
          </label>
          <div class="row">
            ${field('Checkpoints per upcoming round', 'count', g.checkpointsPerRound, 'number', 'min="1" max="8" required')}
            ${field('Minutes per upcoming round', 'minutes', minutes, 'number', 'min="0" max="30" step="any" required')}
          </div>
          ${field('Photo prompt for upcoming rounds', 'prompt', g.upcomingPrompt, 'text', 'maxlength="120" placeholder="No prompt"')}
          <small>Blank round settings use the upcoming defaults.</small>
        </div>`,
        async (d) => {
          await send({
            action: 'setUpcomingRound',
            allCheckedInSeconds: Number(d.allCheckedInSeconds),
            count: Number(d.count),
            seconds: Math.round(Number(d.minutes) * 60),
            prompt: d.prompt,
          })
          close()
          app.querySelector('[data-do="upcomingRoundSettings"]')?.focus({ preventScroll: true })
        }
      )
      break
    }
    case 'removeQueuedCheckpoint':
    case 'resume':
    case 'pause':
    case 'endRound':
      await send({ action: act, id: value })
      break
    case 'approve':
      await send({ action: 'review', id: value, approve: true })
      break
    case 'approveCheck':
    case 'denyCheck':
      await send({ action: 'reviewCheck', id: value, approve: act === 'approveCheck' })
      break
    case 'reject':
      await send({ action: 'review', id: value, approve: false })
      break
    case 'clearGameData':
      show(
        'Delete all game data',
        '<p>This permanently deletes the current game, teams, players, photos, and event history on this server. It signs everyone out and resets the Game PIN to 1111.</p>' +
          field('Type DELETE to confirm', 'confirmation', '', 'text', 'pattern="DELETE" required autocomplete="off"'),
        async (data) => {
          await send({ action: 'clearGameData', confirmation: data.confirmation })
          toast('All game data deleted')
        },
        'Delete all data'
      )
      break
    case 'reset':
      show(
        'Reset game',
        '<p>Return to the lobby with your current game settings. Event History keeps the last three started games.</p><label class="checkbox"><input name="keep" type="checkbox" checked> Keep teams, players and icons</label>',
        async (d) => {
          await send({ action: 'reset', keep: !!d.keep })
          close()
          setTab('Queue')
        },
        'Reset game'
      )
      break
    default: {
      const message = {
        removeTeam: 'Delete team and unassign members?',
        removePlayer: 'Delete this player and sign them out on all devices?',
        replace: 'Restart with the queued checkpoints? Check-ins will be cleared, eliminations will stand.',
      }[act]
      if (message) decide('Confirm action', message, { action: act, id: value })
    }
  }
}
const feedScroller = (feed) => feed?.closest('.game-feed-page') ? document.scrollingElement : feed
const atFeedBottom = (scroller) => !scroller || scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 16
const chatCooldownRemaining = () => (g?.chatAvailableAt ?? 0) - (Date.now() + skew)
function updateChatSend() {
  clearTimeout(chatCooldownTimer)
  const button = app.querySelector('#feed-chat button[type="submit"]')
  if (!button) return
  const remaining = chatCooldownRemaining()
  button.disabled = busy || remaining > 0
  if (remaining > 0) chatCooldownTimer = setTimeout(updateChatSend, remaining)
}
function paint() {
  const checkpointsScroll = tab === 'Checkpoints' && app.querySelector('#checkpoints, #player-checkpoints')
    ? window.scrollY
    : null
  const previousFeed = app.querySelector('.event-feed ol')
  const previousFullFeed = !!app.querySelector('.game-feed-page')
  const previousScroller = feedScroller(previousFeed)
  const resultScroll = app.querySelector('.picker-results')?.scrollTop
  const feedScroll = previousScroller?.scrollTop ?? 0
  const followFeed = atFeedBottom(previousScroller)
  const previousChat = app.querySelector('#feed-chat input')
  const previousSettingsForms = app.querySelectorAll('#start-game, .round-settings')
  const focused = document.activeElement
  if (previousChat?.form?.dataset.match === g.id) chatDraft = previousChat.value
  app.innerHTML = render(g, tab, unreadGameItems.size, hideChat, feedLimit)
  const roster = modal.querySelector('#team-roster')
  if (roster) {
    const updated = teams(g)
    if (roster.innerHTML !== updated) roster.innerHTML = updated
  }
  const chatInput = app.querySelector('#feed-chat input')
  if (chatInput) {
    chatInput.value = chatDraft
    if (previousChat === focused) {
      chatInput.focus({ preventScroll: true })
      chatInput.setSelectionRange(previousChat.selectionStart, previousChat.selectionEnd)
    }
  }
  const feed = app.querySelector('.event-feed ol')
  const fullFeed = !!app.querySelector('.game-feed-page')
  if (previousFullFeed && !fullFeed) window.scrollTo(0, 0)
  if (feed) {
    const scroller = feedScroller(feed)
    const sameFeed = previousFeed?.dataset.match === g.id && previousFullFeed === fullFeed
    scroller.scrollTop = sameFeed && !followFeed ? feedScroll : scroller.scrollHeight
  }
  app.classList.toggle('entry', !g.me && !g.mod)
  identity.innerHTML = g.mod ? 'Moderator' : playerName(g.players?.find((player) => player.id === g.me)?.name)
  identity.hidden = !identity.textContent
  signOutButton.hidden = !g.me && !g.mod
  renderCheckpoints(g)
  for (const previous of previousSettingsForms) {
    const form = document.getElementById(previous.id)
    if (!form || previous.dataset.match !== g.id) continue
    for (const input of previous.querySelectorAll('input')) {
      const field = form.elements.namedItem(input.name)
      if (field.defaultValue === input.defaultValue) field.value = input.value
      if (input === focused) field.focus({ preventScroll: true })
    }
  }
  const results = app.querySelector('.picker-results')
  if (results && resultScroll) results.scrollTop = resultScroll
  liveCheckpoints(g)
  if (focused?.isConnected && focused.closest('.indoor')) focused.focus({ preventScroll: true })
  showPlaceNames(app, g.mapsKey)
  showPlacePhotos(app, g.mapsKey)
  updateChatSend()
  tick()
  if (checkpointsScroll !== null) window.scrollTo(0, checkpointsScroll)
}
function accept(next) {
  const old = g
  if (old && next.version < old.version && next.id === old.id) return
  g = next
  skew = next.now - Date.now()
  failures = 0
  $('#offline').hidden = true
  if (!old || old.id !== g.id || old.mod !== g.mod || old.me !== g.me) {
    close()
    unreadGameItems.clear()
    chatDraft = ''
    if (!old || old.mod !== g.mod || old.me !== g.me) feedLimit = feedPageSize
    tab = g.mod ? 'Queue' : 'Game'
  } else if (old.version === g.version) {
    return
  } else if (g.me && tab !== 'Game') {
    for (const id of newFeedItemIds(old, g, hideChat)) unreadGameItems.add(id)
  }
  const wasEntry = old && !old.me && !old.mod && !g.me && !g.mod
  if (!wasEntry) paint()
  if (g.mod && old?.mod) {
    const change = g.log
      .filter(
        (x) => !old.log.some((o) => o.id === x.id) && x.actor !== g.sessionId
      )
      .at(-1)
    if (change)
      toast('Another device: ' + change.action + ' at ' + when(change.time) + '. Tap to dismiss.', true)
  }
  const out = g.players?.find((player) => player.id === g.me)?.out
  if (!out && modal.classList.contains('elimination-notice')) close()
  const unseen = g.events?.filter((e) =>
    (e.photo || e.kind === 'elimination' || e.kind === 'teamRestored') && !sessionStorage.getItem(e.id)) || []
  const eliminatesMe = (entry) => out && (entry.victim === g.me || entry.victims?.includes(g.me))
  const event = unseen.find(eliminatesMe) || unseen.at(-1)
  if (event && g.me) {
    for (const notice of unseen) sessionStorage.setItem(notice.id, 'seen')
    if (eliminatesMe(event)) {
      show(
        'You’ve been eliminated',
        event.photo ? '<p>Eliminated by ' +
          playerWithTeam(g, event.by) +
          '</p><img class="preview" alt="Approved elimination photo" src="' +
          image(event.photo) +
          '">' : '<p>' + eventMessage(event) + '</p>'
      )
      modal.classList.add('elimination-notice')
    } else toast(event)
  }
}
function tick() {
  const clock = $('#clock')
  if (!clock || !g) return
  const seconds = Math.max(
    0,
    Math.ceil((g.deadline ? g.deadline - Date.now() - skew : g.remaining) / 1000)
  )
  clock.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  clock.classList.toggle('warn', seconds <= 15)
  if (seconds === 0 && g.deadline && cutoff !== g.deadline && !busy) {
    cutoff = g.deadline
    refresh()
  }
  if (
    g.mod &&
    g.deadline &&
    g.queue.length < roundPlan(g).count &&
    seconds <= 90 &&
    !sessionStorage.getItem('warn' + g.deadline)
  ) {
    sessionStorage.setItem('warn' + g.deadline, '1')
    toast('Queue the next checkpoints before time runs out.')
  }
}
function closeSocket() {
  const connection = socket
  socket = undefined
  connection?.close()
}
function connectSocket() {
  const url = new URL('/api/updates', location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  const connection = socket = new WebSocket(url)
  connection.onopen = () => {
    socketRetries = 0
    socketRetryAt = 0
    schedule()
  }
  connection.onmessage = ({ data }) => {
    if (socket !== connection) return
    changesPending = JSON.parse(data)
    schedule()
  }
  connection.onclose = ({ code }) => {
    if (socket !== connection) return
    socket = undefined
    socketRetryAt = Date.now() + Math.min(60_000, 2000 * 2 ** socketRetries++)
    if (code === 1008) changesPending = true
    schedule()
  }
}
function schedule() {
  clearTimeout(timer)
  if (document.hidden || busy || polling) return
  const hosted = g?.websocketUpdates
  const signedIn = g?.mod || g?.me
  if (hosted && signedIn && !socket && Date.now() >= socketRetryAt && typeof WebSocket !== 'undefined') {
    connectSocket()
  } else if (socket && (!hosted || !signedIn)) {
    closeSocket()
  }
  if (g?.realtime === true && !events && typeof EventSource !== 'undefined') {
    events = new EventSource('/api/events')
    events.addEventListener('change', () => {
      changesPending = true
      schedule()
    })
    events.onerror = schedule
  }
  if (changesPending === true ||
    (changesPending && (changesPending.id !== g?.id || changesPending.version > g.version))) {
    timer = setTimeout(refresh, 0)
    return
  }
  const interval = socket && socket.readyState === WebSocket.OPEN ? 60_000
    : events && events.readyState === EventSource.OPEN ? 20_000
      : g?.realtime ? 2_000 : g?.phase === 'lobby' ? 6_000 : 4_000
  timer = setTimeout(
    refresh,
    failures ? Math.min(30000, 2000 * 2 ** failures) : interval
  )
}
async function refresh() {
  if (polling || (g && document.hidden)) return
  polling = true
  changesPending = false
  try {
    const next = await getJSON('/api/state')
    if (!busy) accept(next)
    else changesPending = true
  } catch (e) {
    failures++
    $('#offline').hidden = false
    console.error(e)
  } finally {
    polling = false
    schedule()
  }
}
async function send(a, bytes) {
  const base = modal.open ? modalState : g
  const payload = { match: base?.id, revision: base?.revision, ...a }
  const headers = { 'X-Camera-BR': '1', 'Content-Type': bytes ? 'image/jpeg' : 'application/json' }
  if (bytes) headers['X-Action'] = JSON.stringify(payload)
  const data = await getJSON('/api/action', {
    method: 'POST',
    headers,
    body: bytes || JSON.stringify(payload),
  })
  accept(data.state)
  return data
}
async function run(fn, button) {
  if (busy) return
  busy = true
  const label = button?.innerHTML
  if (button) {
    button.disabled = true
    if (button.id === 'confirm' && photo) button.textContent = 'Sending…'
  }
  try {
    await fn()
  } catch (e) {
    if (e.name !== 'AbortError') error(e)
    else $('#toast').hidden = true
  } finally {
    if (button?.isConnected) {
      button.disabled = false
      button.innerHTML = label
    }
    busy = false
    updateChatSend()
    schedule()
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-do]')
  if (b) run(() => action(b.dataset.do, b.dataset.id), b.dataset.do === 'copy' ? null : b)
})
document.addEventListener('submit', (e) => {
  e.preventDefault()
  const form = e.target
  const d = Object.fromEntries(new FormData(form))
  if (e.target.id === 'start-game') {
    run(() => startGame({ immunity: Number(d.immunity), freeMisses: Number(d.freeMisses) }), e.submitter)
    return
  }
  if (e.target.id === 'checkpoint-search') {
    const query = d.query.trim()
    if (query) run(() => searchCheckpoints({ query }), e.submitter)
    return
  }
  if (form.classList.contains('round-settings')) {
    const round = Number(form.dataset.round)
    const reset = e.submitter?.value === 'reset'
    run(async () => {
      await send({
        action: 'setRoundOverride', round,
        count: reset || d.count === '' ? null : Number(d.count),
        seconds: reset || d.minutes === '' ? null : Math.round(Number(d.minutes) * 60),
      })
      document.getElementById(form.id)?.reset()
      toast(reset ? `Round ${round} reset to defaults.` : `Round ${round} settings saved.`)
    }, e.submitter)
    return
  }
  if (form.id === 'feed-chat') {
    const message = d.message.trim()
    if (!message || chatCooldownRemaining() > 0) return
    run(async () => {
      const match = form.dataset.match
      if (chatAttempt?.match !== match || chatAttempt.message !== message) {
        chatAttempt = { match, message, request: id() }
      }
      try {
        await send({ action: 'sendChat', message, request: chatAttempt.request })
      } catch (error) {
        if (error.status === 429) changesPending = true
        throw error
      }
      chatAttempt = undefined
      const input = app.querySelector('#feed-chat input')
      if (input?.form.dataset.match === match && input.value === d.message) input.value = ''
      if (g.id === match && chatDraft === d.message) chatDraft = ''
      const feed = app.querySelector('.event-feed ol')
      if (feed?.dataset.match === match) {
        const scroller = feedScroller(feed)
        scroller.scrollTop = scroller.scrollHeight
      }
    }, e.submitter)
    return
  }
  if (e.target.id === 'event-feed-settings') {
    run(() => send({ action: 'setFeedMode', mode: d.mode }), e.submitter)
    return
  }
  const fn =
    e.target.id === 'join' ? () => send({ action: 'join', name: d.name, pin: d.pin }) : () => submitHandler(d)
  run(fn, e.submitter)
})
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    refresh()
  } else {
    clearTimeout(timer)
    events?.close()
    events = undefined
    closeSocket()
  }
})
window.addEventListener('online', refresh)
if (window.visualViewport) {
  const viewport = window.visualViewport
  let keyboardOpen = false
  const positionChatDock = () => {
    const page = app.querySelector('.game-feed-page')
    const dock = page?.querySelector('.game-dock:has(#feed-chat input:focus)')
    const open = !!dock && Math.round(viewport.height * viewport.scale) < window.innerHeight
    const inset = open ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0
    const scroller = feedScroller(page?.querySelector('.event-feed ol'))
    const followFeed = (open && !keyboardOpen) || atFeedBottom(scroller)
    keyboardOpen = open
    document.documentElement.style.setProperty('--chat-keyboard-inset', `${inset}px`)
    if (open) {
      const dockClearance = window.innerHeight - dock.getBoundingClientRect().top
      page.style.setProperty('--chat-feed-padding', `calc(${dockClearance}px + 8px - env(safe-area-inset-bottom))`)
    } else {
      page?.style.removeProperty('--chat-feed-padding')
    }
    if (scroller && followFeed) scroller.scrollTop = scroller.scrollHeight
  }
  viewport.addEventListener('resize', positionChatDock)
  viewport.addEventListener('scroll', positionChatDock)
  document.addEventListener('focusin', positionChatDock)
  document.addEventListener('focusout', () => requestAnimationFrame(positionChatDock))
}
window.addEventListener('pageshow', (e) => {
  if (e.persisted) refresh()
})
setInterval(tick, 250)
async function init() {
  if (launch.startsWith('invite=')) {
    try {
      await send({ action: 'redeem', token: launch.slice(7) })
    } catch (e) {
      toast(e.message)
    }
  }
  await refresh()
}
init()
