import test from 'node:test'
import assert from 'node:assert/strict'
import { customMap, customMaps, defineMap, drawStores, storeAt } from '../public/custom-maps.js'
import { directions, checkpointLabel } from '../public/views.js'

const emporium = customMap('emporium-melbourne')
const empty = { checkpoints: [], queue: [] }

test('Emporium covers the seven public floors, with a distinct checkpoint per store and level', () => {
  assert.deepEqual(emporium.floors, ['LG', 'G', '1', '2', '3', '4', '5'])
  assert.equal(emporium.stores.length, 171)
  assert.equal(new Set(emporium.stores.map((s) => s.name)).size, 169)
  assert.deepEqual(emporium.stores.filter((s) => s.name === 'UNIQLO').map((s) => s.floor), ['LG', 'G', '1'])
})

test('Melbourne venues have their own floor order, landmarks and directions', () => {
  const street = customMap('bourke-street-mall')
  const central = customMap('melbourne-central')
  const qv = customMap('qv-melbourne')
  const arcade = customMap('royal-arcade')
  const levels = (map, name) => map.stores.filter((s) => s.name === name).map((s) => s.floor)
  assert.deepEqual(street.floors, [''])
  const myer = street.stores.find((s) => s.name === 'Myer')
  assert.equal(checkpointLabel(myer), 'Myer')
  assert.match(directions(myer), /314\+Bourke\+Street/)
  assert.deepEqual(central.floors, ['LG', 'G', '1', '2', '3', '4'])
  assert.deepEqual(levels(central, 'Nike'), ['1', '2'])
  assert.deepEqual(levels(central, 'Country Road'), ['1', '2'])
  assert.deepEqual(levels(central, 'Fitness First'), ['4'])
  assert.deepEqual(qv.floors, ['U', '1', '2', '3', '4'])
  assert.equal(qv.defaultFloor, '1')
  assert.deepEqual(levels(qv, 'Woolworths'), ['U'])
  assert.deepEqual(levels(qv, 'Officeworks'), ['1', '2'])
  assert.deepEqual(arcade.floors, ['B', 'G', '1', '2'])
  assert.deepEqual(levels(arcade, 'Dungeon of Magic'), ['B'])
  assert.deepEqual(levels(arcade, 'KICKSTW'), ['1', '2'])
  assert.match(directions(storeAt(arcade.id, 'royal-arcade-2-kickstw')), /314\+Little\+Collins/)
})

test('every map has distinct, reachable locations inside its floor bounds', () => {
  assert.equal(new Set(customMaps.map((map) => map.id)).size, customMaps.length)
  for (const map of customMaps) {
    for (const s of map.stores) {
      const f = map.plans[s.floor].frame
      assert.equal(storeAt(map.id, s.storeId), s)
      assert.ok(s.x >= f.x && s.y >= f.y && s.x + s.w <= f.x + f.w && s.y + s.h <= f.y + f.h, s.name)
      const overlaps = map.stores.filter((other) => other.floor === s.floor &&
        other.x < s.x + s.w && other.y < s.y + s.h && other.x + other.w > s.x && other.y + other.h > s.y)
      assert.deepEqual(overlaps, [s])
      const bounds = { left: s.x, top: s.y, right: s.x + s.w, bottom: s.y + s.h }
      assert.deepEqual(drawStores(map, empty, s.floor, bounds), [s], s.storeId)
    }
  }
})

test('in-view draws use store centres on the selected floor and exclude live and queued locations', () => {
  const [first, second, third] = emporium.stores
  const bounds = { left: first.x, top: first.y, right: first.x + first.w + 1, bottom: first.y + first.h }
  assert.deepEqual(drawStores(emporium, empty, 'LG', bounds), [first])
  const game = { checkpoints: [first], queue: [second] }
  assert.deepEqual(drawStores(emporium, game, 'LG', bounds), [])
  assert.deepEqual(drawStores(emporium, game, '5', { left: 0, right: 1050, top: 0, bottom: 900 }).map((s) => s.floor), ['5', '5'])
  const whole = drawStores(emporium, game, '5', null, () => 0)
  assert.equal(new Set(whole).size, 3)
  assert.equal(whole[0], third)
  assert.ok(whole.every((s) => s !== first && s !== second))
})

test('custom locations can use different floor codes, frames, and walking destinations', () => {
  const map = defineMap({
    id: 'arts-centre', name: 'Arts Centre', frame: [0, 0, 70, 60],
    levels: [
      { code: 'B1', title: 'Studio', units: [['desk', 'Reception', 0, 0, 20, 10]] },
      { code: 'M', title: 'Mezzanine', frame: [0, 0, 55, 40], units: [['desk', 'Reception', 0, 0, 12, 12]] },
    ],
  })
  assert.deepEqual(map.floors, ['B1', 'M'])
  assert.equal(map.plans.M.frame.w, 55)
  assert.notEqual(map.stores[0].storeId, map.stores[1].storeId)
  assert.deepEqual(drawStores(map, empty, 'M', { left: 0, top: 0, right: 15, bottom: 15 }), [map.stores[1]])
  const park = defineMap({
    id: 'park', name: 'Park', frame: [0, 0, 100, 100],
    levels: [{ code: '', title: 'Gardens', units: [['oak', 'Oak', 5, 5, 42, 20, 'Oak', 'tree', 'North Gate']] }],
  })
  assert.equal(checkpointLabel(park.stores[0]), 'Oak')
  assert.equal(park.stores[0].destination, 'North Gate')
  assert.match(directions(emporium.stores[0]), /destination=UNIQLO%2C\+Emporium\+Melbourne/)
})
