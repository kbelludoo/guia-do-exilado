// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
// If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
// Rules engine from another project (NOTICE.md). App code stays out of this folder: see ../temple-engine.ts.

import { rooms, restricted } from './rooms.mjs'

export const coord = (i) => 'ABCDEFGHI'[i % 9] + (1 + Math.floor(i / 9))
export const adj = Array.from({ length: 81 }, (_, i) =>
  [i - 9, i % 9 === 8 ? -1 : i + 1, i + 9, i % 9 === 0 ? -1 : i - 1].filter((x) => x >= 0 && x < 81),
)
export const direction = (i, j) => ({ '-9': 1, 1: 2, 9: 4, '-1': 8 })[j - i]
export const pairedRoom = {
  alchemy: 'armoury',
  armoury: 'alchemy',
  thaumaturge: 'corruption',
  corruption: 'thaumaturge',
}
const anyNeighbor = new Set(['path', 'architect', ...restricted])
export const canExtendFrom = (room) => room.id === 'path' || rooms[room.id].links.length > 0
export const pathAnchor = (c) => c.id === 'path' && !c.converted
export function connects(a, b, i, j) {
  if (!a || !b) return false
  if (a.id === 'generator' && b.id === 'path') return !!(b.mask & direction(j, i))
  if (b.id === 'generator' && a.id === 'path') return !!(a.mask & direction(i, j))
  return (
    anyNeighbor.has(a.id) ||
    anyNeighbor.has(b.id) ||
    rooms[a.id].links.includes(b.id) ||
    rooms[b.id].links.includes(a.id)
  )
}
export const linked = (b, i) => adj[i].filter((j) => connects(b[i], b[j], i, j))
export function reachable(b, from = 76) {
  const seen = new Set(b[from] ? [from] : [])
  for (const i of seen) for (const j of linked(b, i)) seen.add(j)
  return seen
}
export function needsConnection(c) {
  return !!c && c.id !== 'architect' && !restricted.includes(c.id)
}
