import test from 'node:test'
import assert from 'node:assert/strict'
import { candidate, compareFloors, insideMall, placeFloor } from '../public/place-picker.js'
import { checkpointLabel } from '../public/views.js'

test('floor component takes precedence over formatted address and shop number', () => {
  const point = candidate({
    id: 'store', displayName: 'Books', location: { lat: -37, lng: 145 },
    addressComponents: [{ types: ['floor'], longText: 'Level 03' }],
    formattedAddress: 'Shop 216, Ground Floor, Example Centre',
  })
  assert.equal(point.floor, '3')
  assert.equal(point.placeId, 'store')
  assert.equal(point.name, 'Books')
  assert.equal(checkpointLabel(point), 'Books · Level 3')
})

test('unsupported floor metadata leaves the checkpoint usable without a level', () => {
  assert.equal(candidate({ addressComponents: [{ types: ['floor'], longText: '???' }] }).floor, '')
})

test('mall address floor notation is normalized without guessing from unit numbers', () => {
  for (const [formattedAddress, expected] of [
    ['Shop 21, Lower Ground, Melbourne', 'LG'],
    ['Shop LG07B/300 Lonsdale St', 'LG'],
    ['Ground Floor Shop GD008', 'G'],
    ['Floor LG/211 La Trobe St', 'LG'],
    ['Shop L01 155A', '1'],
    ['Level 1, Shop 153', '1'],
    ['2nd Floor, 300 Example St', '2'],
    ['Level -1', 'B1'],
    ['Shop 263/211 La Trobe St', ''],
    ['Grounds Coffee, 2 North Street', ''],
    [undefined, ''],
  ]) assert.equal(placeFloor({ formattedAddress }), expected, formattedAddress)
})

test('floor ordering is numeric from basements up, with unknown last', () => {
  assert.deepEqual(['', '10', '2', 'B1', 'G', 'B2', 'LG', '1'].sort(compareFloors),
    ['B2', 'B1', 'LG', 'G', '1', '2', '10', ''])
})

test('a mall requires explicit membership, not just a pin within its viewport', () => {
  const place = { id: 'shop', containingPlaces: [{ id: 'other' }, { id: 'mall' }] }
  assert.ok(insideMall(place, 'mall'))
  assert.ok(!insideMall(place, 'elsewhere'))
  assert.ok(!insideMall({ id: 'shop' }, 'mall'))
  assert.ok(!insideMall({ ...place, id: 'mall' }, 'mall'))
  assert.ok(insideMall({ id: 'shop' }, null))
})
