import { esc, btn, directions, placeNameAttr, section, checkpointLabel, checkpointPhoto, checkpointTitle } from './views.js'
import { candidate, compareFloors, insideMall, placeFloor } from './place-picker.js'
import { roundPlan } from './rounds.js'
import { mountIndoor } from './indoor.js'

const melbourne = { center: { lat: -37.8136, lng: 144.9631 }, zoom: 15 }
let loader
let mapError
let activeInfo
document.addEventListener('click', (event) => {
  if (!activeInfo || event.composedPath().includes(activeInfo.getContent())) return
  activeInfo.close()
  activeInfo = null
}, { capture: true })
const placeDetails = new Map()
const mallDetails = new Map()
let placeQuotaUntil = 0
const pendingNames = new Map()
const nameObserver = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue
    const key = pendingNames.get(target)
    nameObserver.unobserve(target)
    pendingNames.delete(target)
    if (target.isConnected) fillPlaceName(target, key)
  }
})
const placePhotos = new Map()
const checkpointPreviews = new Map()
const pendingPhotos = new Map()
const photoObserver = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue
    const key = pendingPhotos.get(target)
    photoObserver.unobserve(target)
    pendingPhotos.delete(target)
    if (key && target.isConnected) fillCheckpointPhoto(target, key)
  }
}, { rootMargin: '120px' })
const boards = {
  moderator: { pins: [], candidates: [] },
  player: { pins: [], candidates: [] },
}

function loadMaps(key) {
  if (!loader) {
    loader = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      const callback = 'cameraBrMapsReady'
      const params = new URLSearchParams({ key, v: 'weekly', loading: 'async', callback })
      script.src = 'https://maps.googleapis.com/maps/api/js?' + params
      script.async = true
      window[callback] = () => {
        delete window[callback]
        resolve()
      }
      window.gm_authFailure = () => {
        mapError = 'Google Maps authorization failed. Check the key, billing, and allowed site addresses.'
        for (const board of Object.values(boards)) {
          if (board.status) board.status.textContent = mapError
        }
        reject(Error(mapError))
      }
      script.onerror = () => {
        delete window[callback]
        reject(Error('Google Maps could not load. Check your connection and refresh.'))
      }
      document.head.append(script)
    })
  }
  return loader
}

function startMap(board, g, moderator) {
  if (!g.mapsKey) {
    board.status.textContent = moderator
      ? 'Set GOOGLE_MAPS_API_KEY to choose landmarks.'
      : 'Google Maps is not configured. Use the walking directions below.'
    return
  }
  if (board.loading) return
  board.loading = loadMaps(g.mapsKey).then(async () => {
    const { Map, InfoWindow } = await google.maps.importLibrary('maps')
    const { AdvancedMarkerElement, PinElement } = await google.maps.importLibrary('marker')
    board.Marker = AdvancedMarkerElement
    board.Pin = PinElement
    board.info = new InfoWindow()
    board.map = new Map(board.canvas, {
      ...melbourne,
      mapId: g.mapId || 'DEMO_MAP_ID',
      mapTypeControl: true,
      mapTypeControlOptions: { mapTypeIds: ['roadmap', 'satellite'] },
      streetViewControl: false,
      maxZoom: 22,
      ...(moderator && {
        gestureHandling: 'greedy', clickableIcons: true, zoomControl: true,
        cameraControl: false, fullscreenControl: false,
      }),
    })
    if (moderator) {
      board.map.addListener('click', (event) => {
        if (!event.placeId || board.latest.phase === 'finished') return
        event.stop()
        pickPlace(board, event.placeId)
      })
    }
    updateMap(board, moderator)
  }).catch((error) => {
    board.status.textContent = error.message
  })
}
async function updateMap(board, moderator) {
  if (!board.map || mapError) return
  const { mallPlaceId } = board.latest
  if (board.mallPlaceId !== mallPlaceId) {
    board.mallPlaceId = mallPlaceId
    board.mallBounds = null
    if (!mallPlaceId) {
      board.map.setOptions({ restriction: null })
      board.canvas.style.visibility = ''
      if (moderator) board.map.moveCamera(melbourne)
    } else {
      board.canvas.style.visibility = 'hidden'
      try {
        const mall = await getMall(mallPlaceId)
        if (board.mallPlaceId !== mallPlaceId) return
        if (!mall.viewport || mall.viewport.isEmpty()) throw Error('Google has no map bounds for this mall.')
        board.mallBounds = mall.viewport
        board.map.setOptions({ restriction: { latLngBounds: mall.viewport, strictBounds: !moderator } })
        board.canvas.style.visibility = ''
        board.map.fitBounds(mall.viewport, 0)
      } catch (error) {
        if (board.mallPlaceId === mallPlaceId) board.status.textContent = error.message
      }
    }
  }
  if (board.latest.mallPlaceId && !board.mallBounds) return
  updatePins(board, moderator)
}

function pickerFields(mallPlaceId) {
  const fields = ['id', 'displayName', 'location', 'formattedAddress', 'addressComponents']
  if (mallPlaceId) fields.push('containingPlaces')
  return fields
}

async function pickPlace(board, placeId) {
  const { id, mallPlaceId } = board.latest
  const request = board.pick = Symbol()
  const current = () => board.pick === request && board.element.isConnected &&
    board.latest.id === id && board.latest.mallPlaceId === mallPlaceId &&
    board.latest.phase !== 'finished' && !document.querySelector('dialog[open]')
  let message = ''
  clearTimeout(board.feedbackTimer)
  board.feedback.textContent = 'Looking up place…'
  try {
    if (scheduledPlaces(board.latest).has(placeId)) throw Error('This place is already queued or live.')
    let point = visibleCandidates(board).find((item) => item.placeId === placeId)
    if (!point) {
      const { Place } = await google.maps.importLibrary('places')
      const place = new Place({ id: placeId })
      await place.fetchFields({ fields: [...pickerFields(mallPlaceId), 'photos'] })
      if (!current()) return
      if (!insideMall(place, mallPlaceId))
        throw Error('Google doesn’t list this place inside the selected mall. Try another store.')
      point = candidate(place)
      rememberPlace(placeId, {
        name: point.name, floor: point.floor, lookup: Promise.resolve({ ...point, photo: place.photos?.[0] ?? null }),
      })
    }
    if (!current()) return
    if (scheduledPlaces(board.latest).has(placeId)) throw Error('This place is already queued or live.')
    chooseCheckpoint(point)
  } catch (error) {
    if (current()) message = error.message || 'Could not load this place.'
  } finally {
    if (board.pick === request) {
      board.feedback.textContent = message
      if (message) board.feedbackTimer = setTimeout(() => { board.feedback.textContent = '' }, 4000)
    }
  }
}

function chooseCheckpoint(checkpoint) {
  document.dispatchEvent(new CustomEvent('newcheckpoint', { detail: checkpoint }))
}

function getMall(placeId) {
  if (!mallDetails.has(placeId)) {
    const lookup = google.maps.importLibrary('places').then(async ({ Place }) => {
      const mall = new Place({ id: placeId })
      await mall.fetchFields({ fields: ['viewport'] })
      return mall
    })
    mallDetails.set(placeId, lookup)
    lookup.catch(() => {
      if (mallDetails.get(placeId) === lookup) mallDetails.delete(placeId)
    })
  }
  return mallDetails.get(placeId)
}

export async function findMalls(query) {
  const board = boards.moderator
  if (!board.map || mapError) throw Error(mapError || 'Wait for Google Maps to load.')
  const { Place } = await google.maps.importLibrary('places')
  const { places } = await Place.searchByText({
    textQuery: query,
    includedType: 'shopping_mall',
    useStrictTypeFiltering: true,
    fields: ['id', 'displayName', 'viewport'],
    locationBias: board.map.getBounds(),
    maxResultCount: 6,
  })
  return places.filter((mall) => mall.viewport && !mall.viewport.isEmpty()).map((mall) => {
    mallDetails.set(mall.id, Promise.resolve(mall))
    rememberPlace(mall.id, { ...placeDetails.get(mall.id), name: mall.displayName })
    return { id: mall.id, name: mall.displayName || 'Shopping mall' }
  })
}

function rememberPlace(placeId, entry) {
  if (placeDetails.size >= 512 && !placeDetails.has(placeId))
    placeDetails.delete(placeDetails.keys().next().value)
  placeDetails.set(placeId, entry)
}

function googlePlace(placeId, key) {
  let entry = placeDetails.get(placeId)
  if (!entry?.lookup || (entry.retryAt && Date.now() >= entry.retryAt)) {
    if (Date.now() < placeQuotaUntil) return Promise.reject(Error('Google Places lookup quota reached'))
    entry = { name: entry?.name }
    entry.lookup = loadMaps(key).then(async () => {
      if (mapError) throw Error(mapError)
      const { Place } = await google.maps.importLibrary('places')
      const place = new Place({ id: placeId })
      await place.fetchFields({ fields: [...pickerFields(), 'photos'] })
      entry.name = place.displayName
      entry.floor = placeFloor(place)
      return { name: entry.name, floor: entry.floor, location: place.location, photo: place.photos?.[0] ?? null }
    })
    rememberPlace(placeId, entry)
    entry.lookup.catch((error) => {
      entry.retryAt = Date.now() + 30_000
      if (error.code === 'RESOURCE_EXHAUSTED') placeQuotaUntil = Date.now() + 300_000
    })
  }
  return entry.lookup
}

function fillPlaceName(node, key) {
  const { placeName: placeId, placeFallback: fallback } = node.dataset
  const setName = ({ name, floor } = {}) => {
    if (!node.isConnected) return
    const checkpoint = node.classList.contains('checkpoint-name')
    if (checkpoint && floor && !node.dataset.placeFloor) node.dataset.placeFloor = floor
    const title = checkpointTitle(name || fallback, node.dataset.placeFloor)
    node.textContent = title + (!name && /^Checkpoint(?: \d+)?$/.test(fallback) ? ' · name unavailable' : '')
    if (checkpoint) node.title = node.textContent
  }
  const known = placeDetails.get(placeId)
  if (known?.name) return setName(known)
  if (!key || mapError) return setName()
  googlePlace(placeId, key).then(setName).catch(() => setName())
}

export function showPlaceNames(root, key) {
  for (const node of pendingNames.keys()) {
    if (node.isConnected) continue
    nameObserver.unobserve(node)
    pendingNames.delete(node)
  }
  for (const node of root.querySelectorAll('[data-place-name]')) {
    if (node.hasAttribute('data-defer-place-name') && !placeDetails.get(node.dataset.placeName)?.name) {
      if (pendingNames.has(node)) continue
      pendingNames.set(node, key)
      nameObserver.observe(node)
    } else fillPlaceName(node, key)
  }
}

function googlePhoto(placeId, key) {
  if (!placePhotos.has(placeId)) {
    if (placePhotos.size >= 32) placePhotos.delete(placePhotos.keys().next().value)
    placePhotos.set(placeId, googlePlace(placeId, key).then(async (details) => {
      if (details.photo !== undefined) return details.photo
      if (mapError || Date.now() < placeQuotaUntil) return
      const { Place } = await google.maps.importLibrary('places')
      const place = new Place({ id: placeId })
      await place.fetchFields({ fields: ['photos'] })
      return place.photos?.[0]
    }).catch(() => undefined))
  }
  return placePhotos.get(placeId)
}

async function fillMapPreview(target, key) {
  if (!target.isConnected) return
  try {
    const placeId = target.dataset.checkpointPhoto
    const previewId = (target.closest('dialog') ? 'dialog:' : 'card:') + placeId
    let preview = checkpointPreviews.get(previewId)
    if (!preview) {
      const [{ location }, { Map }, { AdvancedMarkerElement }] = await Promise.all([
        googlePlace(placeId, key),
        google.maps.importLibrary('maps'),
        google.maps.importLibrary('marker'),
      ])
      if (!target.isConnected) return
      if (!location || mapError) {
        target.hidden = true
        return
      }
      preview = document.createElement('div')
      preview.className = 'checkpoint-mini-map'
      preview.setAttribute('aria-label', 'Checkpoint map preview')
      target.replaceChildren(preview)
      const map = new Map(preview, {
        center: location, zoom: 16, mapId: 'DEMO_MAP_ID',
        disableDefaultUI: true, gestureHandling: 'none', keyboardShortcuts: false,
        clickableIcons: false,
      })
      new AdvancedMarkerElement({ map, position: location })
      if (checkpointPreviews.size >= 32) checkpointPreviews.delete(checkpointPreviews.keys().next().value)
      checkpointPreviews.set(previewId, preview)
    } else {
      target.replaceChildren(preview)
    }
    const caption = document.createElement('figcaption')
    caption.textContent = 'Map preview · no photo'
    target.append(caption)
  } catch {
    target.hidden = true
  }
}

async function fillCheckpointPhoto(target, key) {
  try {
    const photo = await googlePhoto(target.dataset.checkpointPhoto, key)
    if (!target.isConnected) return
    if (!photo) {
      await fillMapPreview(target, key)
      return
    }
    const img = document.createElement('img')
    img.alt = 'Landmark photo'
    img.src = photo.getURI({ maxWidth: 240, maxHeight: 180 })
    const details = target.parentElement.querySelector('.checkpoint-details')
    const credit = document.createElement(details ? 'small' : 'figcaption')
    credit.className = 'checkpoint-photo-credit'
    credit.append('Google Maps')
    for (const author of photo.authorAttributions ?? []) {
      if (!author.displayName) continue
      credit.append(' · ')
      if (author.uri) {
        const link = document.createElement('a')
        link.href = author.uri
        link.target = '_blank'
        link.rel = 'noreferrer'
        link.textContent = author.displayName
        credit.append(link)
      } else credit.append(author.displayName)
    }
    img.addEventListener('error', () => {
      credit.remove()
      fillMapPreview(target, key)
    }, { once: true })
    target.append(img)
    ;(details ?? target).append(credit)
  } catch {
    await fillMapPreview(target, key)
  }
}

export function showPlacePhotos(root, key) {
  for (const node of pendingPhotos.keys()) {
    if (node.isConnected) continue
    photoObserver.unobserve(node)
    pendingPhotos.delete(node)
  }
  if (!key || mapError) return
  for (const node of root.querySelectorAll('[data-checkpoint-photo][hidden]')) {
    node.hidden = false
    pendingPhotos.set(node, key)
    photoObserver.observe(node)
  }
}

async function updatePins(board, moderator) {
  if (!board.map || mapError) return
  const { checkpoints, queue, id, turn } = board.latest
  const planning = moderator && board.latest.phase !== 'finished'
  const candidates = planning ? visibleCandidates(board) : []
  const scheduled = !checkpoints.length && planning ? queue.slice(0, roundPlan(board.latest).count) : checkpoints
  const list = [...scheduled, ...candidates]
  const signature = JSON.stringify([id, turn, scheduled, candidates])
  if (signature === board.signature) return
  board.signature = signature
  if (!checkpoints.length) board.focusedRound = undefined
  const render = board.render = Symbol()
  board.info.close()
  for (const pin of board.pins) pin.map = null
  board.pins = []
  const locations = await Promise.allSettled(list.map((checkpoint) =>
    checkpoint.placeId && !checkpoint.location
      ? googlePlace(checkpoint.placeId, board.latest.mapsKey)
      : { name: checkpoint.name, location: checkpoint.location || { lat: checkpoint.lat, lng: checkpoint.lng } }
  ))
  if (render !== board.render || mapError) return
  const bounds = new google.maps.LatLngBounds()
  const accent = moderator && scheduled.length ? getComputedStyle(board.canvas).getPropertyValue('--lime').trim() : ''
  let missing = false
  let locatedCheckpoints = 0
  for (const [i, result] of locations.entries()) {
    if (result.status !== 'fulfilled' || !result.value.location) {
      missing = true
      continue
    }
    const checkpoint = list[i]
    const { location, name = checkpoint.name } = result.value
    const title = checkpointTitle(name, checkpoint.floor || result.value.floor)
    const pin = new board.Marker({ map: board.map, position: location, title, gmpClickable: true })
    if (moderator && i < scheduled.length) {
      pin.append(new board.Pin({ background: accent, borderColor: '#364c16', glyphColor: '#364c16' }))
      pin.zIndex = 100
    } else if (candidates.includes(checkpoint)) {
      pin.append(new board.Pin({
        background: '#1664c7', borderColor: '#fff', glyphColor: '#fff',
        ...(checkpoint.floor && checkpoint.floor.length <= 2 && { glyphText: checkpoint.floor }),
      }))
    }
    pin.addEventListener('gmp-click', () => {
      if (candidates.includes(checkpoint)) {
        pickPlace(board, checkpoint.placeId)
        return
      }
      const content = document.createElement('div')
      content.className = 'map-info'
      content.innerHTML = `<strong>${esc(title)}</strong><br>${directions({ ...checkpoint, name })}`
      board.info.setContent(content)
      board.info.open({ map: board.map, anchor: pin })
      activeInfo = board.info
    })
    board.pins.push(pin)
    if (i < checkpoints.length) {
      locatedCheckpoints++
      bounds.extend(location)
    }
  }
  board.status.textContent = missing ? 'Some checkpoints could not be located. Use their directions links.' : ''
  const focusKey = id + ':' + turn
  const focusCurrent = moderator ? board.focusedRound !== focusKey : !board.latest.mallPlaceId
  if (focusCurrent && !bounds.isEmpty()) {
    board.focusedRound = focusKey
    if (locatedCheckpoints === 1) {
      board.map.setCenter(bounds.getCenter())
      board.map.setZoom(16)
    } else board.map.fitBounds(bounds, 35)
  }
}

function expandPicker(board, expanded) {
  board.element.classList.toggle('expanded', expanded)
  board.expand.textContent = expanded ? 'Exit map' : 'Expand map'
  board.expand.setAttribute('aria-expanded', String(expanded))
}

function mount(board, root, g, moderator) {
  if (!board.element) {
    board.element = document.createElement('div')
    board.canvas = document.createElement('div')
    board.canvas.className = 'map'
    board.status = document.createElement('p')
    board.status.setAttribute('role', 'status')
    board.element.append(board.canvas, board.status)
    if (moderator) {
      board.element.className = 'picker'
      board.search = document.createElement('form')
      board.search.id = 'checkpoint-search'
      board.search.innerHTML = `<label for="checkpoint-query">Search places</label>
        <div class="row">
          <input id="checkpoint-query" name="query" type="search" required maxlength="160"
            placeholder="Landmark, address, or type of place">
          <div class="actions">
            <button type="submit">Search</button>
            ${btn('drawCheckpoints', 'Random draw')}
          </div>
        </div>`
      board.toolbar = document.createElement('div')
      board.toolbar.className = 'picker-tools'
      board.toolbar.innerHTML = `${btn('browsePlaces', 'Browse here', '', 'small')}
        <button type="button" class="small" aria-expanded="false">Expand map</button>`
      board.expand = board.toolbar.lastElementChild
      board.expand.onclick = () => expandPicker(board, !board.element.classList.contains('expanded'))
      board.element.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') expandPicker(board, false)
      })
      board.feedback = document.createElement('div')
      board.levels = document.createElement('div')
      board.levels.className = 'mall-levels'
      board.levels.setAttribute('role', 'group')
      board.levels.setAttribute('aria-label', 'Filter results by floor')
      board.feedback.className = 'picker-feedback'
      board.feedback.setAttribute('role', 'status')
      board.results = document.createElement('div')
      board.results.className = 'picker-results'
      board.element.prepend(board.toolbar, board.levels)
      board.canvas.after(board.search)
      board.canvas.before(board.feedback)
      board.element.append(board.results)
    }
  }
  root.prepend(board.element)
  board.canvas.hidden = !g.mapsKey
  board.latest = g
  if (board.search) {
    board.search.hidden = !g.mapsKey || g.phase === 'finished'
    board.toolbar.hidden = board.search.hidden
    if (board.search.hidden) expandPicker(board, false)
    renderResults(board)
    board.search.elements.query.placeholder = g.mallPlaceId ? 'Search inside this mall' : 'Landmark, address, or type of place'
  }
  startMap(board, g, moderator)
  updateMap(board, moderator)
}

export function liveCheckpoints(g) {
  const root = document.querySelector('#live-checkpoint-map')
  if (root && g.customMapId) return mountIndoor(root, g)
  if (root) mount(boards.player, root, g, false)
  else if (boards.player.map && !g.checkpoints?.length && boards.player.latest) {
    boards.player.latest = { ...boards.player.latest, checkpoints: [] }
    updatePins(boards.player, false)
  }
}

function upcomingRounds(g) {
  const groups = []
  const defaultMinutes = Number((g.settings.seconds / 60).toFixed(4))
  const lastOverride = Math.max(g.round + 1, ...Object.keys(g.roundOverrides ?? {}).map(Number))
  let offset = 0
  while (offset < g.queue.length || g.round + groups.length < lastOverride) {
    const round = g.round + groups.length + 1
    const { count, seconds } = roundPlan(g, round)
    const override = g.roundOverrides?.[round]
    const minutes = override?.seconds == null ? '' : Number((override.seconds / 60).toFixed(4))
    const group = g.queue.slice(offset, offset + count)
    offset += count
    const list = group.map((checkpoint) => `<article class="checkpoint-card">${checkpointPhoto(checkpoint)}<div class="checkpoint-details">
      <b class="checkpoint-name" title="${esc(checkpoint.name)}"${placeNameAttr(checkpoint)}>${checkpointLabel(checkpoint)}</b>
      <div class="row">${directions(checkpoint)}
      ${checkpoint.storeId ? btn('locateStore', 'Show on map', checkpoint.storeId, 'small') : ''}
      ${btn('removeQueuedCheckpoint', 'Remove', checkpoint.id, 'small flat')}</div></div></article>`).join('')
    const duration = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
    groups.push(section('Round ' + round,
      `<p${group.length < count ? ' class="warn"' : ''}>${group.length} / ${count} ${count === 1 ? 'checkpoint' : 'checkpoints'} · ${duration}</p>
      <form id="round-settings-${round}" class="round-settings" data-round="${round}" data-match="${esc(g.id)}"
        aria-label="Round ${round} settings" aria-description="Blank round settings use the upcoming defaults.">
        <label>Checkpoints
          <input name="count" type="number" min="1" max="8" value="${override?.count ?? ''}" placeholder="${g.checkpointsPerRound}">
        </label>
        <label>Minutes
          <input name="minutes" type="number" min="0" max="30" step="any" value="${minutes}" placeholder="${defaultMinutes}">
        </label>
        <div class="actions">
          <button type="submit" class="primary small">Save</button>
          <button type="submit" value="reset" class="small" formnovalidate aria-label="Reset round ${round} to defaults">Reset</button>
        </div>
      </form>${list}`))
  }
  return `<section>${btn('upcomingRoundSettings', 'Upcoming round defaults', '', 'small')}${groups.join('')}</section>`
}

const scheduledPlaces = (g) => new Set([...g.queue, ...g.checkpoints].map((checkpoint) => checkpoint.placeId))

function visibleCandidates(board) {
  return board.floor == null ? board.candidates : board.candidates.filter((item) => item.floor === board.floor)
}

export function resultFloor(placeId) {
  return boards.moderator.candidates.find((item) => item.placeId === placeId)?.floor || undefined
}

function refreshResults(board) {
  board.results.scrollTop = 0
  renderResults(board)
  showPlacePhotos(board.results, board.latest.mapsKey)
  updatePins(board, true)
}

function renderResults(board) {
  const floors = [...new Set(board.candidates.map((item) => item.floor))].sort(compareFloors)
  if (!floors.includes(board.floor)) board.floor = null
  const label = (floor) => floor ? 'Level ' + floor : 'Floor unknown'
  board.levels.hidden = !floors.some(Boolean) || board.search.hidden
  board.levels.innerHTML = !board.levels.hidden ? [null, ...floors].map((level) =>
    `<button type="button" data-do="mallFloor" data-id="${esc(level ?? '*')}"
      aria-label="${esc(level === null ? 'All floors' : label(level))}"
      aria-pressed="${level === board.floor}">${esc(level === '' ? '?' : level ?? 'All')}</button>`).join('') : ''
  const results = visibleCandidates(board)
  board.results.hidden = !results.length || board.search.hidden
  if (board.results.hidden) {
    board.results.replaceChildren()
    return
  }
  const list = results.map((point) => {
    const title = esc(checkpointTitle(point.name, point.floor))
    return `<article class="checkpoint-card">
      ${checkpointPhoto(point)}<div class="checkpoint-details">
        <h3 class="checkpoint-name" title="${title}"${placeNameAttr(point)}>${title}</h3>
        ${!point.floor && board.latest.mallPlaceId ? '<small>Floor unknown</small>' : ''}
        <p>${esc(point.address)}</p>
        ${btn('queueResult', 'Add to queue', point.placeId, 'primary small')}
      </div></article>`
  }).join('')
  const note = floors.some(Boolean) ? '<p>Filter blue pins and results by floor.</p>'
    : board.latest.mallPlaceId ? '<p>Google hasn’t listed floors for these results.</p>' : ''
  const scroll = board.results.scrollTop
  board.results.innerHTML = section(results.length === 1 ? '1 place' : `${results.length} places`, note + list,
    btn('clearCheckpointResults', 'Clear results', '', 'small flat'))
  board.results.scrollTop = scroll
}

export function renderCheckpoints(g) {
  const root = document.querySelector('#checkpoints')
  if (!root) return
  const board = boards.moderator
  const finished = g.phase === 'finished'
  const locked = Boolean(g.queue.length)
  const setup = g.phase === 'lobby'
  const lockedNote = setup && locked ? '<p>Remove queued checkpoints before changing the play area.</p>' : ''
  if (g.customMapId) {
    board.pick = null
    board.candidates = []
    board.floor = null
    root.innerHTML = `<div class="row"><h1>Checkpoints</h1>
      ${setup ? `<div class="actions">${btn('chooseCustomMap', 'Change map', '', 'small', locked)}
        ${btn('clearMall', 'Use city map', '', 'small flat', locked)}</div>` : ''}</div>
      ${lockedNote}<div id="checkpoint-map"></div>${finished ? '' : upcomingRounds(g)}`
    mountIndoor(root.querySelector('#checkpoint-map'), g)
    return
  }
  if (board.latest?.id !== g.id && board.map && !g.mallPlaceId) {
    board.map.moveCamera(melbourne)
  }
  const scheduled = scheduledPlaces(g)
  if (board.latest?.mallPlaceId !== g.mallPlaceId || board.latest?.id !== g.id || g.phase === 'finished') {
    board.candidates = []
    board.floor = null
    board.pick = null
    if (board.feedback) board.feedback.textContent = ''
    if (board.search) board.search.reset()
  }
  board.candidates = board.candidates.filter((candidate) => !scheduled.has(candidate.placeId))
  const mapButtons = Boolean(g.mapsKey)
  const mallControls = setup
    ? btn('chooseCustomMap', 'Custom map', '', 'small', locked) +
      (mapButtons ? btn('chooseMall', g.mallPlaceId ? 'Change mall' : 'Choose mall', '', 'small', locked) : '') +
      (g.mallPlaceId ? btn('clearMall', 'Use city map', '', 'small flat', locked) : '')
    : ''
  root.innerHTML = `<h1>Checkpoints</h1>
    ${mallControls || g.mallPlaceId ? `<div class="row space">
      <span>${g.mallPlaceId ? `<b${placeNameAttr({ placeId: g.mallPlaceId, name: 'Shopping mall' })}>Shopping mall</b>` : 'City map'}</span>
      <div class="actions">${mallControls}</div></div>` : ''}
    ${lockedNote}
    <div id="checkpoint-map"></div>
    ${mapButtons && (g.checkpoints.length || (!finished && g.queue.length)) ? `<p class="checkpoint-map-key">Green pins: ${g.checkpoints.length ? 'current' : 'next'} round</p>` : ''}
    ${finished ? '' : `
      ${mapButtons ? '<p>Tap a place or pin to add it. Browse here finds places in view. Check walking routes before queuing.</p>' : ''}
      ${upcomingRounds(g)}`}`
  mount(board, root.querySelector('#checkpoint-map'), g, true)
  showPlaceNames(root, g.mapsKey)
  showPlacePhotos(root, g.mapsKey)
}

export function selectFloor(value) {
  const board = boards.moderator
  board.floor = value === '*' ? null : value
  board.pick = null
  board.feedback.textContent = ''
  refreshResults(board)
  if (!board.element.classList.contains('expanded') && board.floor)
    board.levels.scrollIntoView({ block: 'start' })
}

export function clearCheckpointResults() {
  const board = boards.moderator
  board.candidates = []
  board.floor = null
  refreshResults(board)
}

export async function findCheckpoints({ random = false, query = '' } = {}) {
  const board = boards.moderator
  const match = board.latest.id
  const mallPlaceId = board.latest.mallPlaceId
  const bounds = mallPlaceId && (query || random) ? board.mallBounds : board.map?.getBounds()
  if (mallPlaceId && !board.mallBounds) throw Error('Wait for the mall to load.')
  if (!bounds || mapError) throw Error(mapError || 'Wait for Google Maps to load.')
  const { Place } = await google.maps.importLibrary('places')
  const fields = pickerFields(mallPlaceId)
  let search
  if (query) {
    search = Place.searchByText({ textQuery: query, fields, locationRestriction: bounds, maxResultCount: mallPlaceId ? 20 : 8 })
  } else {
    const center = bounds.getCenter()
    const corner = bounds.getNorthEast()
    const radius = Math.hypot(
      (corner.lat() - center.lat()) * 111320,
      (corner.lng() - center.lng()) * 111320 * Math.cos(center.lat() * Math.PI / 180)
    )
    if (radius > 3000) throw Error('Zoom in to a walkable area before searching.')
    search = Place.searchNearby({
      fields,
      locationRestriction: { center, radius: Math.max(1, radius) },
      ...(random ? {
        includedTypes: mallPlaceId ? ['store', 'restaurant', 'cafe', 'bakery', 'clothing_store', 'book_store']
          : ['park', 'tourist_attraction', 'cafe', 'library', 'museum', 'shopping_mall'],
      } : { rankPreference: google.maps.places.SearchNearbyRankPreference.DISTANCE }),
      maxResultCount: 20,
    })
  }
  const { places } = await search
  if (board.latest.id !== match || board.latest.mallPlaceId !== mallPlaceId || board.latest.phase === 'finished') return 0
  const scheduled = scheduledPlaces(board.latest)
  const results = places.filter((place) =>
    place.location && bounds.contains(place.location) &&
    !scheduled.has(place.id) &&
    insideMall(place, mallPlaceId)
  ).map(candidate)
  if (random) {
    for (let i = results.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[results[i], results[j]] = [results[j], results[i]]
    }
  }
  if (query || random) board.floor = null
  board.feedback.textContent = ''
  board.candidates = random ? results.slice(0, 3) : results.sort((a, b) => compareFloors(a.floor, b.floor))
  for (const { name, location, placeId, floor } of board.candidates)
    rememberPlace(placeId, { name, floor, lookup: Promise.resolve({ name, location, floor }) })
  refreshResults(board)
  return board.candidates.length
}

