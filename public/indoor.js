import { btn, checkpointLabel, directions, esc } from './views.js'
import { customMap, drawStores, storeAt } from './custom-maps.js'
import { mapViewport } from './map-viewport.js'

let current
const normalize = (text) => text.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '')
let measure
function textWidth(line) {
  if (measure === undefined) {
    measure = document.createElement('canvas').getContext('2d')
    if (measure) measure.font = 'bold 100px Arial, sans-serif'
  }
  return measure?.measureText(line).width ?? line.length * 65
}

function unit(store, state) {
  const { name, label = name, storeId, x, y, w, h, kind } = store
  const lines = label.split('|')
  const widest = Math.max(...lines.map(textWidth))
  const size = Math.min(32, (h - 14) / (lines.length * 1.1), (w - 14) * 100 / widest)
  const text = lines.map((line, i) =>
    `<text x="${w / 2}" y="${h / 2 + (i - (lines.length - 1) / 2) * size * 1.1}" font-size="${size}">${esc(line)}</text>`
  ).join('')
  const shape = store.shape ? `<path d="${esc(store.shape)}"/>`
    : `<rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="9"/>`
  return `<g data-store="${esc(storeId)}" class="unit ${esc(kind)} ${state}" transform="translate(${x} ${y})"
    role="button" aria-label="${esc(name)}${state ? ', ' + state : ''}" tabindex="0">
    <title>${esc(name)}</title>${shape}${text}</g>`
}

function plan(map, floor, status) {
  const { outline, signs, lifts, escalators, artwork, frame } = map.plans[floor]
  return `<path class="walkway" d="${esc(outline)}"/>
    ${artwork ? `<image href="${esc(artwork)}" x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}"/>` : ''}
    ${signs.map(([x, y, name, angle = 0]) =>
      `<text class="map-sign" transform="translate(${x} ${y}) rotate(${angle})">${esc(name)}</text>`).join('')}
    ${escalators.map(([x, y]) => `<g class="map-symbol" transform="translate(${x} ${y})">
      <title>Escalators</title><rect x="-28" y="-17" width="56" height="34" rx="17"/>
      <path d="M-17 8h7L9 -8h8M-5 9L5 1M-5 -1L5 -9"/></g>`).join('')}
    ${lifts.map(([x, y]) => `<g class="map-symbol" transform="translate(${x} ${y})">
      <title>Lifts</title><rect x="-22" y="-19" width="44" height="38" rx="8"/>
      <path d="M-8 10v-20m-6 6 6-6 6 6M8-10v20m-6-6 6 6 6-6"/></g>`).join('')}
    ${map.stores.filter((s) => s.floor === floor).map((s) => unit(s, status(s))).join('')}`
}

function createBoard(map, game) {
  const floorName = (floor) => map.plans[floor].title
  const find = 'Find a ' + map.locationType + (map.floors.length > 1 ? ' on any floor' : '')
  const panel = document.createElement('div')
  panel.className = 'indoor'
  panel.innerHTML = `<div class="row indoor-heading">
      <div><small>Custom map</small><h3>${esc(map.name)}</h3></div>
      <button type="button" class="small" data-map="expand" aria-expanded="false">Expand</button>
    </div>
    <div class="mall-levels" role="group" aria-label="Map floor" ${map.floors.length === 1 ? 'hidden' : ''}></div>
    <div class="floor-stage">
      <svg tabindex="0" role="group" aria-label="Store map"></svg>
    </div>
    <div class="row map-tools">
      <div class="floor-summary"></div>
      <div class="actions">
        <button type="button" data-map="minus" aria-label="Zoom out">−</button>
        <button type="button" data-map="plus" aria-label="Zoom in">+</button>
        <button type="button" class="small" data-map="fit">Fit</button>
      </div>
    </div>
    <div class="draw-controls" role="group" aria-label="Random draw">
      <strong>Random draw</strong>
      <button type="button" class="small" data-map="view">In view</button>
      <button type="button" class="small" data-map="all">${esc(map.drawAll)}</button>
    </div>
    <input type="search" aria-label="${esc(find)}" placeholder="${esc(find)}">
    <div class="store-results" aria-live="polite"></div>
    <small class="map-note">Approximate layout · Drag to move, pinch to zoom or tap a ${esc(map.locationType)}.
      ${map.directory ? `<a href="${esc(map.directory)}" target="_blank" rel="noreferrer">Directory</a>` : ''}</small>`
  const $ = (selector) => panel.querySelector(selector)
  const svg = $('svg')
  const search = $('input')
  const results = $('.store-results')
  const viewport = mapViewport(svg, (id) => select(id, false))
  let floor
  let selected
  let draw
  let turn
  let latest
  let signature
  let onlyFloor = false
  function filterCards() {
    const list = panel.closest('#player-checkpoints')
    const filter = list?.querySelector('.floor-filter input')
    if (!filter) return
    filter.checked = onlyFloor
    for (const card of list.querySelectorAll('[data-store-floor]')) {
      card.hidden = onlyFloor && card.dataset.storeFloor !== floor
    }
    list.querySelector('.floor-empty').hidden = !onlyFloor || latest.checkpoints.some((s) => s.floor === floor)
  }
  function status(store) {
    if (latest.checkpoints.some((s) => s.storeId === store.storeId)) return 'live'
    if (latest.queue?.some((s) => s.storeId === store.storeId)) return 'queued'
    if (store === selected || draw?.includes(store)) return 'chosen'
    return ''
  }
  function clear() {
    search.value = ''
    draw = selected = null
  }
  function changeFloor(level) {
    floor = level
    const frame = map.plans[floor].frame
    $('.floor-stage').style.setProperty('--plan-ratio', frame.w / frame.h)
    viewport.fit(frame)
    filterCards()
  }
  function select(id, center) {
    const store = storeAt(map.id, id)
    if (!store) return
    clear()
    selected = store
    if (store.floor !== floor) changeFloor(store.floor)
    if (center) viewport.focus(store)
    render()
  }
  function showResults() {
    const query = normalize(search.value)
    const items = selected ? [selected] : draw ?? (query ? map.stores.filter((s) => normalize(s.name).includes(query)) : null)
    if (!items) {
      results.replaceChildren()
      return
    }
    const label = selected ? 'Selected ' + esc(map.locationType) : draw ? `Draw (${draw.length})` : 'Search results'
    const after = selected ? $('.map-tools') : draw ? $('.draw-controls') : search
    if (after.nextElementSibling !== results) after.after(results)
    results.innerHTML = `<div class="row"><b>${label}</b>
      <button type="button" class="small flat" data-map="clear">Clear</button></div>
      ${!items.length ? `<p>${draw ? 'No available locations here. Try a different area.' : 'No matching locations.'}</p>` : ''}
      ${items.map((s) => {
        const state = status(s)
        const scheduled = state === 'live' || state === 'queued'
        return `<div class="row store-row"><div>
          <button type="button" data-focus="${s.storeId}" class="flat small">${checkpointLabel(s)}</button>
          ${directions(s)}</div>
          ${scheduled ? `<small>${state === 'live' ? 'Live' : 'Queued'}</small>` :
            latest.mod && latest.phase !== 'finished' ? btn('queueStore', 'Add to queue', s.storeId, 'small primary') : ''}
        </div>`
      }).join('')}`
  }
  function render() {
    const live = latest.checkpoints
    const queued = latest.queue ?? []
    const count = map.stores.filter((s) => s.floor === floor).length
    $('.draw-controls').hidden = !latest.mod || latest.phase === 'finished'
    $('.mall-levels').innerHTML = map.floors.map((level) => {
      const num = live.filter((s) => s.floor === level).length
      return `<button type="button" data-level="${level}" aria-pressed="${level === floor}"
        aria-label="${esc(floorName(level))}${num ? ', ' + num + ' live' : ''}">${level}${num ? '<i></i>' : ''}</button>`
    }).join('')
    $('.floor-summary').innerHTML = `<b>${esc(floorName(floor))}</b> · ${count} ${count === 1 ? 'location' : 'locations'}
      ${live.length ? '<span class="live-key">Live</span>' : ''}${queued.length ? '<span class="queue-key">Queued</span>' : ''}`
    svg.setAttribute('aria-label', map.name + ', ' + floorName(floor))
    svg.innerHTML = plan(map, floor, status)
    showResults()
  }
  function expand(value) {
    panel.classList.toggle('expanded', value)
    const button = $('[data-map=expand]')
    button.textContent = value ? 'Exit map' : 'Expand'
    button.setAttribute('aria-expanded', String(value))
    viewport.update()
    if (!value) panel.scrollIntoView({ block: 'start' })
  }
  search.addEventListener('input', () => {
    draw = selected = null
    render()
  })
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.classList.contains('expanded')) expand(false)
  })
  panel.addEventListener('click', (e) => {
    const button = e.target.closest('button')
    if (!button) return
    const { level, focus, map: action } = button.dataset
    if (focus) locate(focus)
    else if (level !== undefined) {
      clear()
      changeFloor(level)
      render()
      $('.mall-levels [aria-pressed=true]').focus({ preventScroll: true })
    } else if (action === 'expand') expand(!panel.classList.contains('expanded'))
    else if (action === 'plus') viewport.zoom(1.5)
    else if (action === 'minus') viewport.zoom(1 / 1.5)
    else if (action === 'fit') viewport.fit()
    else if (action === 'clear' || action === 'view' || action === 'all') {
      clear()
      if (action !== 'clear') draw = drawStores(map, latest, floor, action === 'view' ? viewport.bounds() : null)
      render()
    }
  })
  function locate(id) {
    select(id, true)
    svg.scrollIntoView({ block: 'center' })
  }
  return {
    key: boardKey(game),
    destroy: viewport.destroy,
    locate,
    mount(root, g) {
      root.append(panel)
      latest = g
      const filter = root.parentElement.querySelector('.floor-filter input')
      if (filter) filter.onchange = () => {
        onlyFloor = filter.checked
        filterCards()
      }
      const next = JSON.stringify([g.turn, g.phase, g.checkpoints, g.queue])
      if (floor === undefined || (!g.mod && turn !== g.turn)) {
        turn = g.turn
        clear()
        onlyFloor = false
        changeFloor(!g.mod && g.checkpoints.length ? g.checkpoints[0].floor : map.defaultFloor)
      }
      if (signature !== next) render()
      filterCards()
      signature = next
      viewport.update()
    },
  }
}

function boardKey(g) {
  return [g.id, g.customMapId, g.mod, g.me].join(':')
}
export function mountIndoor(root, g) {
  const map = customMap(g.customMapId)
  if (!map) {
    root.textContent = 'This map is unavailable. Use the directions on the checkpoint cards.'
    return
  }
  if (current?.key !== boardKey(g)) {
    current?.destroy()
    current = createBoard(map, g)
  }
  current.mount(root, g)
}
export function locateStore(id) {
  current?.locate(id)
}
