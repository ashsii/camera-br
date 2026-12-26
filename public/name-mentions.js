// Match complete names in moderator-written text. A shared name needs an explicit team label.
export function nameMentions(text, teams, players) {
  if (!text || !(teams.length || players.length)) return []
  const names = new Map(teams.map((team) => [team.name.toLowerCase(), { kind: 'team', icon: team.icon }]))
  for (const { name } of players) {
    const key = name.toLowerCase()
    names.set(key, names.has(key) ? null : { kind: 'player' })
  }
  for (const { name, icon } of teams) {
    const key = 'team ' + name.toLowerCase()
    if (!/^team(?:\s|$)/i.test(name) && !names.has(key)) names.set(key, { kind: 'team', icon })
  }
  const pattern = [...names.keys()]
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')
  const matches = text.matchAll(new RegExp(`(^|[^\\p{L}\\p{N}\\p{M}_])(${pattern})(?![\\p{L}\\p{N}\\p{M}_])`, 'giu'))
  return Array.from(matches, (match) => {
    const name = names.get(match[2].toLowerCase())
    return name && { ...name, at: match.index + match[1].length, length: match[2].length }
  }).filter(Boolean)
}
