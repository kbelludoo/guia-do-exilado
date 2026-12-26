// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
// If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
// Rules engine from another project (NOTICE.md). App code stays out of this folder: see ../temple-engine.ts.

import { coord, adj, direction, pathAnchor } from './connections.mjs'

function layout(forges, mirrored) {
  const at = Object.fromEntries(adj.map((_, i) => [coord(i), mirrored ? i + 8 - 2 * (i % 9) : i]))
  const positions = (cells) => cells.split(' ').map((cell) => at[cell])
  const route = new Map()
  function segment(cells, ...ids) {
    cells.forEach((i, n) => route.set(i, ids[n % ids.length]))
    return cells
  }
  const anchor = forges ? at.D4 : at.F4
  const landing = new Set([anchor, ...adj[anchor], anchor - 10, anchor - 8, anchor + 8, anchor + 10])
  const plan = { at, anchor, landing, route, forges }
  if (forges) {
    const entry = segment(
      positions('E8 F8 G8 G9 H9 I9 I8 I7 I6'),
      'path',
      'generator',
      'thaumaturge',
      'alchemy',
      'armoury',
      'garrison',
      'spymaster',
      'garrison',
      'armoury',
    )
    const edge = segment(positions('I5 I4 I3 I2 I1 H1 G1 F1 E1 D1 C1 B1 A1 A2 A3 A4 A5'), 'smithy', 'golem')
    segment(
      positions('B5 C5 C6 D6 E6 F6 G6 G7'),
      'armoury',
      'alchemy',
      'thaumaturge',
      'sacrifice',
      'corruption',
      'thaumaturge',
      'alchemy',
      'armoury',
    )
    segment(positions('H7 H6 H5 G5 F5'), 'smithy', 'golem')
    segment(positions('F4 G4'), 'armoury', 'garrison')
    segment(positions('H4 H3 H2 G2 F2 E2 D2 D3'), 'commander', 'garrison')
    const road = positions('E7 E6 E5 E4 E3 E2 F2 G2 H2 D2 C2 B2')
    return {
      ...plan,
      road,
      edge,
      entry,
      bridge: [],
      legion: positions('I9 I7'),
      innerRoad: road.filter((i) => route.has(i)),
    }
  }
  const forge = segment(positions('D9 C9 B9 A9 A8 A7 A6 A5 A4 A3 A2 A1'), 'golem', 'smithy')
  const corner = positions('D9 C9 A7 A6')
  const military = positions('B1 C1 D1 E1 F1 G1 H1 I1 I2 I3 I4 I5 I6 I7 I8 I9 H9 G9 G8')
  segment(military.slice(0, 6), 'armoury', 'garrison', 'spymaster', 'garrison', 'armoury', 'garrison')
  segment(military.slice(6, -1), 'commander', 'garrison')
  segment([at.G8], 'armoury')
  const bridge = segment(
    positions('H8 H7 H6 H5 H4 H3 H2'),
    'alchemy',
    'thaumaturge',
    'corruption',
    'sacrifice',
    'thaumaturge',
    'alchemy',
    'armoury',
  )
  const inner = positions('G2 F2 E2 D2 C2 B2 B3 B4 C4 D4 E4')
  segment(inner.slice(0, 2), 'smithy', 'armoury')
  segment(inner.slice(2), 'alchemy', 'thaumaturge')
  const road = positions('E8 D8 C8 B8 B7 B6 B5 B4 B3 B2')
  return {
    ...plan,
    road,
    forge,
    corner,
    military,
    bridge,
    inner,
    legion: positions('C1 E1'),
    innerRoad: road.filter((i) => inner.includes(i)),
  }
}

const layouts = [layout(false, false), layout(false, true), layout(true, false), layout(true, true)]

export function matches(plan, board, i) {
  const id = board[i]?.id
  return id === plan.route.get(i) || (plan.legion.includes(i) && id === 'legion')
}

export function supportsGenerator(plan, card) {
  return pathAnchor(card) && card.mask & direction(plan.at.E8, plan.at.F8)
}

function established(plan, board, core) {
  const { at, forges } = plan
  if (forges) return core.has(at.F8) && (core.has(at.G8) || core.has(at.G9))
  return core.has(at.B1) && (core.has(at.C1) || board[at.B2]?.id === 'path')
}

export function chooseLayout(board, boss) {
  let best
  for (const plan of layouts) {
    const { route, road, anchor } = plan
    const entry = board[plan.at.E8]
    if (plan.forges && entry && !supportsGenerator(plan, entry)) continue
    const core = new Set()
    const blocked = []
    for (const i of route.keys()) {
      if (!board[i]) continue
      if (matches(plan, board, i)) core.add(i)
      else if (board[i].id !== 'path' || !road.includes(i)) blocked.push(i)
    }
    if (board[anchor] && anchor !== boss) blocked.push(anchor)
    if (best && (core.size <= best.core.size || (core.size < 12 && !established(plan, board, core))))
      continue
    best = { plan, core, blocked }
  }
  return best
}
