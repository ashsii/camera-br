import { emporium } from './emporium.js'
import { bourkeStreetMall } from './bourke-street-mall.js'
import { melbourneCentral } from './melbourne-central.js'
import { qvMelbourne } from './qv-melbourne.js'
import { royalArcade } from './royal-arcade.js'

export function defineMap(config) {
  const { levels, ...map } = config
  if (!map.name || !/^[a-z0-9-]+$/.test(map.id)) throw Error('Invalid map ID or name')
  const floors = levels.map((level) => level.code)
  const stores = []
  const plans = Object.create(null)
  const ids = new Set()
  for (const { code, title, units, frame = map.frame, ...details } of levels) {
    if (typeof code !== 'string' || !title || plans[code] || !units.length || !frame ||
        frame.length !== 4 || !frame.every(Number.isFinite) || frame[2] <= 0 || frame[3] <= 0)
      throw Error('Invalid map level in ' + map.name)
    const [x, y, w, h] = frame
    plans[code] = {
      title, frame: { x, y, w, h }, outline: `M${x} ${y}h${w}v${h}h-${w}Z`,
      signs: [], lifts: [], escalators: [], ...details,
    }
    for (const [id, name, left, top, width, height, label = name, kind = 'shop', destination] of units) {
      const storeId = [map.id, code, id].join('-')
      if (ids.has(storeId) || !id || !name || !/^[a-zA-Z0-9_-]+$/.test(storeId) ||
          ![left, top, width, height].every(Number.isFinite) || !(width > 0 && height > 0))
        throw Error('Invalid map location ' + storeId)
      ids.add(storeId)
      stores.push({
        storeId, customMapId: map.id, name, floor: code, label, kind, x: left, y: top, w: width, h: height,
        shape: details.shapes?.[id], note: details.notes?.[id],
        destination: destination ?? [name, map.name, map.address].filter(Boolean).join(', '),
      })
    }
  }
  const defaultFloor = map.defaultFloor ?? floors[0]
  if (!plans[defaultFloor]) throw Error('No starting floor for ' + map.name)
  return { locationType: 'location', drawAll: 'Whole map', ...map, defaultFloor, floors, plans, stores }
}

export const customMaps = [
  emporium, bourkeStreetMall, melbourneCentral, qvMelbourne, royalArcade,
].map(defineMap)
export const customMap = (id) => customMaps.find((map) => map.id === id)

// Use the same directory on the server and in the browser. Only IDs cross the
// wire when a moderator chooses a store. The floor is part of its identity.
export function storeAt(mapId, storeId) {
  return customMap(mapId)?.stores.find((store) => store.storeId === storeId)
}

export function drawStores(map, game, floor, bounds, random = Math.random) {
  const scheduled = new Set([...game.checkpoints, ...game.queue].map((s) => s.storeId))
  const pool = map.stores.filter((store) => {
    if (scheduled.has(store.storeId)) return false
    if (!bounds) return true
    const x = store.x + store.w / 2
    const y = store.y + store.h / 2
    return store.floor === floor && x >= bounds.left && x <= bounds.right &&
      y >= bounds.top && y <= bounds.bottom
  })
  const results = []
  while (pool.length && results.length < 3) {
    results.push(pool.splice(Math.floor(random() * pool.length), 1)[0])
  }
  return results
}
