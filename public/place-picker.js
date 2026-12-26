export const validFloor = (floor) =>
  typeof floor === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} .-]{0,23}$/u.test(floor)

// Maps JS doesn't expose an indoor level selector. Use explicit floor information
// only: a shop or suite number isn't necessarily on the corresponding level.
export function placeFloor(place) {
  const component = place.addressComponents?.find((part) => part.types.includes('floor'))
  const address = place.formattedAddress || ''
  const raw = component?.longText || component?.shortText ||
    address.match(/\b(?:lower ground|upper ground|ground|basement|mezzanine|\d+(?:st|nd|rd|th))\s+(?:floor|level)\b/i)?.[0] ||
    address.match(/\b(?:level|floor|lvl)\s*:?\s*(-?\d+|B\d+|LG|UG|G|M|ground|basement|mezzanine)\b/i)?.[1] ||
    address.match(/\b(lower ground|upper ground)\b/i)?.[1] ||
    address.match(/\bL(\d+)\b/i)?.[1] ||
    address.match(/(?:^|,\s*|\bshop\s+)(LG|UG|GD)(?=\s*\d|\s*,)/i)?.[1]
  if (!raw) return ''
  const value = raw.toUpperCase().replace(/\b(?:LEVEL|FLOOR|LVL)\b/g, '').trim()
    .replace(/^(\d+)(ST|ND|RD|TH)$/, '$1').replace(/^L(?=\d)/, '')
  const aliases = { 'LOWER GROUND': 'LG', 'UPPER GROUND': 'UG', GROUND: 'G', GD: 'G', BASEMENT: 'B1', MEZZANINE: 'M' }
  const floor = aliases[value] || value.replace(/^-/, 'B').replace(/^(B?)0+(?=\d)/, '$1')
  return validFloor(floor) ? floor : ''
}

function floorRank(floor) {
  if (/^B\d+$/.test(floor)) return -Number(floor.slice(1))
  if (/^\d+$/.test(floor)) return Number(floor)
  return ({ LG: -0.5, G: 0, UG: 0.25, M: 0.5 })[floor] ?? (floor ? 1000 : 2000)
}

export function compareFloors(a, b) {
  return floorRank(a) - floorRank(b) || a.localeCompare(b, undefined, { numeric: true })
}

export function insideMall(place, mallPlaceId) {
  return !mallPlaceId || (place.id !== mallPlaceId &&
    Boolean(place.containingPlaces?.some((parent) => parent.id === mallPlaceId)))
}

export function candidate(place) {
  return {
    placeId: place.id, name: place.displayName || 'Landmark', location: place.location,
    address: place.formattedAddress, floor: placeFloor(place),
  }
}
