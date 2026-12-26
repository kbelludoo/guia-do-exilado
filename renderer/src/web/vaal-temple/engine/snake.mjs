// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
// If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
// Rules engine from another project (NOTICE.md). App code stays out of this folder: see ../temple-engine.ts.

import { coord, adj, linked, connects, needsConnection, pathAnchor, pairedRoom } from './connections.mjs'
import { rooms, restricted } from './rooms.mjs'
import { matches, supportsGenerator } from './layouts.mjs'

const protectedLength = 32
function depths(board) {
  if (!board[76]) return new Map()
  const depth = new Map([[76, 0]])
  for (const [i, d] of depth) for (const j of linked(board, i)) if (!depth.has(j)) depth.set(j, d + 1)
  return depth
}
function existingChain(board, depth, boss) {
  const path = new Set()
  let tip = depth.has(boss) ? boss : 76
  if (!depth.has(boss) || depth.get(boss) < protectedLength)
    for (const [i, d] of depth) if (d > depth.get(tip)) tip = i
  for (let i = tip; depth.get(i) > 0; i = linked(board, i).find((j) => depth.get(j) === depth.get(i) - 1))
    path.add(i)
  return path
}
function supply(ids) {
  const counts = {}
  for (const id of ids) counts[id] = (counts[id] ?? 0) + 1
  return counts
}
function bridgeNeeds({ bridge, route }, missing) {
  return supply(bridge.filter(missing).map((i) => route.get(i)))
}
export function bridgeReserve(chain) {
  if (!chain || chain.adaptive || chain.anchored) return {}
  const { plan, core } = chain
  if (plan.forges) {
    const left = supply(plan.edge.filter((i) => !core.has(i)).map((i) => plan.route.get(i)))
    return { smithy: Math.min(2, left.smithy ?? 0), golem: Math.min(2, left.golem ?? 0) }
  }
  return bridgeNeeds(plan, (i) => !core.has(i))
}
function connectRoad(board, active, target, { route, road, landing }) {
  const queue = new Map([[target, []]])
  for (const [i, trail] of queue) {
    if (active.has(i) && pathAnchor(board[i])) return new Set(trail)
    if (board[i] && i !== target) continue
    for (const j of adj[i])
      if (!queue.has(j) && (!route.has(j) || road.includes(j)) && (!landing.has(j) || landing.has(target)))
        queue.set(j, [...trail, i])
  }
  return new Set()
}

export function profileFor(board, active, farm, cards, boss, { plan, core, blocked }) {
  const { at, anchor, forges, forge, route, road, bridge, military } = plan
  const depth = depths(board)
  const recent = farm.history?.slice(-3) ?? []
  const longest = Math.max(...depth.values())
  const anchored = active.has(boss) && depth.get(boss) >= protectedLength
  const adaptive =
    (anchored && boss !== anchor) ||
    blocked.some((i) => i !== boss && !restricted.includes(board[i].id)) ||
    (longest >= 15 && core.size < longest / 2 && !active.has(at.B1))
  const outer = (forges ? plan.edge : military).filter((i) => core.has(i) && active.has(i)).length
  const relocating =
    !adaptive &&
    !anchored &&
    boss !== anchor &&
    boss !== -1 &&
    (outer >= 15 || road.includes(boss) || (route.has(boss) && (forges || !plan.inner.includes(boss))))
  const approach = !adaptive && !forges && !active.has(at.B1) && !active.has(at.C1) && !active.has(at.A1)
  const retire = forges
    ? plan.edge.every((i) => core.has(i)) && [at.F5, at.H6, at.C6, at.F6].every((i) => core.has(i))
    : forge.every((i) => core.has(i)) && core.has(at.B1)
  const helper = new Set(approach || (forges && !retire) ? road : [])
  if (!adaptive && !anchored && !forges) {
    for (let n = 0; n < 7; n++) if (!board[forge[4 + n]]) for (const i of road.slice(0, n + 4)) helper.add(i)
  }
  const blockedRoad =
    !forges && [...helper].some((i) => board[i] && (board[i].id !== 'path' || board[i].converted))
  const detour = blockedRoad ? connectRoad(board, active, at.B2, plan) : new Set()
  const toBoss = relocating && !active.has(boss) ? connectRoad(board, active, boss, plan) : new Set()
  const diverted =
    adaptive ||
    (blockedRoad && approach && !detour.size && !active.has(at.B2) && !relocating) ||
    board.some((c, i) => c?.id === 'sacrifice' && i !== (forges ? at.D6 : at.H5))
  const spine = diverted ? existingChain(board, depth, boss) : core
  const needs =
    !diverted && !forges && (outer >= 12 || active.has(at.G8)) ? bridgeNeeds(plan, (i) => !board[i]) : {}
  const offered = supply(cards.map((c) => c.id))
  const bank = Object.keys(needs).length > 0
  const missing = {}
  for (const [id, n] of Object.entries(needs)) {
    const count = n - (offered[id] ?? 0)
    if (count > 0) missing[id] = count
  }
  const ready = bank && !Object.keys(missing).length
  const partial = bridge.some((i) => board[i])
  const repair = repairDistances(board, active)
  const loose = [...active].filter((i) => {
    const c = board[i]
    return (
      i !== 76 &&
      !spine.has(i) &&
      !c.locked &&
      !restricted.includes(c.id) &&
      !['architect', 'spymaster', 'vault'].includes(c.id) &&
      linked(board, i).length === 1
    )
  })
  const loss =
    recent.length === 3 ? recent.reduce((n, s) => n + Math.max(0, s.sent - s.kept), 0) / 3 : active.size / 8
  const need = Math.max(0, Math.ceil(loss) - loose.length)
  const stalled = recent.length === 3 && recent.every((s) => s.kept <= s.before)
  return {
    plan,
    boss,
    core: spine,
    depth,
    anchored,
    adaptive: diverted,
    outer,
    relocating: !diverted && relocating,
    approach,
    helper,
    detour,
    toBoss,
    needs,
    missing,
    bank,
    ready,
    partial,
    repair,
    need,
    retire,
    stalled,
  }
}

export function reservedSlot(p, i) {
  return p && !p.adaptive && (p.plan.landing.has(i) || p.plan.route.has(i) || p.helper.has(i))
}

export function obsoletePath(p, i) {
  return p?.retire && !p.adaptive && (p.plan.forges ? p.plan.road : p.plan.innerRoad).includes(i)
}

export function describeChain(p, board) {
  if (!p) return null
  const { anchor, at, forges, innerRoad, military } = p.plan
  if (p.repair.size)
    return {
      label: 'Reconnect the chain',
      detail: 'Reconnect the rooms cut off from the entrance to get their bonuses back.',
    }
  if (p.anchored)
    return {
      label: 'Keep the Architect alive',
      detail:
        'Clear the chain and skip the boss. ' +
        (p.need
          ? 'Add spare side rooms to help protect the chain.'
          : 'Keep spare branches for the next run.'),
    }
  if (p.adaptive)
    return {
      label: 'Keep building on your chain',
      detail: 'Build from an open end. Avoid connecting the chain back to itself.',
    }
  if (p.relocating)
    return {
      label: 'Move the Architect',
      detail: `Keep ${coord(anchor)} and its neighbors open. Defeat the Architect when you can, then check where he lands.`,
    }
  if (forges) {
    if (!p.core.has(at.F8))
      return {
        label: 'Build toward ' + coord(at.F8),
        detail: `Use a Path at E8 with an exit toward ${coord(at.F8)}. Place a Generator there to start the chain.`,
      }
    if (!p.retire)
      return {
        label: 'Extend the Smithy chain',
        detail:
          'Use temporary Paths up the center and along row 2. Alternate Smithies and Golem Works around the edge.',
      }
    if (innerRoad.some((i) => board[i]?.id === 'path'))
      return {
        label: 'Leave lost Paths empty',
        detail: 'Keep E8. Mark only the Paths you actually lose. Fill the gaps with rooms as they open.',
      }
    return {
      label: 'Build toward ' + coord(anchor),
      detail: 'Finish the inner chain. Keep the Architect alive once connected.',
    }
  }
  if (p.approach)
    return {
      label: p.detour.size ? 'Route around the blockage' : 'Build toward ' + coord(at.B1),
      detail: `Use Paths to reach ${coord(at.B2)}. Place an Armoury at ${coord(at.B1)} and build along both edges.`,
    }
  if (!p.bank && p.retire && p.outer === military.length && innerRoad.some((i) => board[i]?.id === 'path'))
    return {
      label: 'Leave lost Paths empty',
      detail:
        'Keep the outer chain connected. Mark lost Paths here and save those tiles for the inner chain.',
    }
  if (p.bank) {
    const { sacrifice, ...rest } = p.missing
    const missing = Object.entries(rest).map(([id, n]) => rooms[id].name + (n === 1 ? '' : ' ×' + n))
    if (missing.length)
      return {
        label: 'Save Uromoti for ' + coord(at.H8) + ' to ' + coord(at.H2),
        detail: missing.join(', ') + '.' + (sacrifice ? ' Wait for a Sacrificial Chamber card.' : ''),
      }
    if (!board[at.G8])
      return {
        label: 'Reach ' + coord(at.G8),
        detail: `Place an Armoury at ${coord(at.G8)} before starting the link from ${coord(at.H8)} to ${coord(at.H2)}.`,
      }
    return {
      label: sacrifice ? 'Wait for a Sacrificial Chamber' : 'Finish the chain to ' + coord(at.H2),
      detail: `Link ${coord(at.H8)} to ${coord(at.H2)} in one turn. Keep both Alchemy Labs at tier II or lower.`,
    }
  }
  if (p.outer >= military.length && board[anchor]?.id === 'architect')
    return {
      label: 'Reach the Architect from E4',
      detail: `Link the inner chain to ${coord(anchor)}. Leave the Architect alive.`,
    }
  return {
    label: 'Build along the edges',
    detail: `Alternate Smithies and Golem Works along column ${coord(at.A1)[0]}. Extend the other side with Garrisons and Commanders toward ${coord(at.G8)}.`,
  }
}

function repairDistances(board, active) {
  const distances = new Map()
  for (let i = 0; i < board.length; i++) {
    const c = board[i]
    if (needsConnection(c) && !active.has(i)) distances.set(i, 0)
  }
  for (const [i, d] of distances) {
    for (const j of adj[i]) if (!board[j] && !distances.has(j)) distances.set(j, d + 1)
  }
  return distances
}

function forgeFit(p, b, i, card, join) {
  const { at, innerRoad } = p.plan
  if (card.id === 'path' && !supportsGenerator(p.plan, card)) return -Infinity
  if (join) return 170
  if (innerRoad.includes(i) && !p.retire) return -Infinity
  if ((i === at.C1 && !b[at.A1]) || (i === at.G1 && !b[at.I1])) return -Infinity
  if (i === at.I8 && b.some((c) => c?.id === 'spymaster')) return -Infinity
  if (i === at.D3 && !b[at.D2]) return -Infinity
  if (i === at.F8) return 140
  return 105
}

function blocksChain({ plan, approach, need }, b, i, card, links) {
  const temporary = links.every((j) => b[j].id === 'path' && plan.road.includes(j))
  if (temporary && !(approach && need && [plan.at.C7, plan.at.D7, plan.at.E7].includes(i))) return true
  let branches = 0
  for (const j of adj[i]) {
    const future = plan.route.get(j)
    if (future && (pairedRoom[card.id] === future || (future === 'garrison' && card.id === 'synth')))
      return true
    const neighbor = future ? { id: future } : b[j]
    if (connects(card, neighbor, i, j) && ++branches > 1) return true
  }
  return false
}

export function snakeFit(p, b, active, card, i, end, near, join) {
  if (!p) return 0
  if (i === 76) return 135
  const { id, source } = card
  const { adaptive, anchored, helper, detour, toBoss, relocating, bank, ready, needs } = p
  const links = near.filter((j) => connects(card, b[j], i, j))
  const depth = Math.max(0, ...links.map((j) => p.depth.get(j) ?? 0))
  const gap = p.repair.get(i)
  const repair = join
    ? 65
    : gap > 1 && near.every((j) => (p.repair.get(j) ?? Infinity) > gap)
      ? Math.max(0, 25 - 4 * gap)
      : 0
  if (!adaptive) {
    const { at, route, road, landing, corner, bridge, inner, military, forges } = p.plan
    const desired = route.get(i),
      correct = desired === id
    if (forges) {
      if (correct) return forgeFit(p, b, i, card, join)
      if (id === 'path' && helper.has(i)) return 85
      if (!anchored && road.includes(i) && !join) return -Infinity
    }
    if (source && bank && needs[id] && !bridge.includes(i) && !join) return -Infinity
    if (helper.has(i) || detour.has(i) || toBoss.has(i)) {
      if (id === 'path') return toBoss.has(i) ? 109 : detour.has(i) ? 94 : 82
      if (!correct && !join && !repair) return -Infinity
    }
    if (correct) {
      const n = military.indexOf(i)
      if (n > 0 && !active.has(military[n - 1]) && !join && !b[military[n - 1]]) return -Infinity
      if (bridge.includes(i) && !active.has(at.G8) && !p.partial && !join) return -Infinity
      if (!b[at.A9] && corner.includes(i) && corner.every((j) => j === i || matches(p.plan, b, j)))
        return -Infinity
      if (bridge.includes(i) && bank && !ready && !p.partial && !join) return -Infinity
      if (i === at.D1 && b.some((c) => c?.id === 'spymaster') && !join) return -Infinity
      const previous = inner[inner.indexOf(i) - 1] ?? at.H2
      if (inner.includes(i) && (!active.has(previous) || !matches(p.plan, b, previous)) && !join)
        return -Infinity
      if (i === at.B1) return 135
      if (i === at.D1) return 160
      if (bridge.includes(i) && ready) return 190
      return (military.includes(i) ? 106 : 85) + repair
    }
    if (desired && !join && !toBoss.has(i)) return -Infinity
    if (relocating && landing.has(i) && !toBoss.has(i) && !join && !landing.has(p.boss)) return -Infinity
    if (!anchored && landing.has(i) && !toBoss.has(i) && !repair) return -Infinity
    if (
      ((id === 'spymaster' && !b[forges ? at.I8 : at.D1]) ||
        (id === 'sacrifice' && !b[forges ? at.D6 : at.H5])) &&
      !join
    )
      return -Infinity
    if (toBoss.has(i)) return 75
    if (!repair && source && !p.stalled) return -Infinity
    if (!repair && id === 'path' && p.retire && road.includes(i)) return -Infinity
    if (!forges && !anchored && !repair && blocksChain(p, b, i, card, links)) return -Infinity
    if (!repair && links.length > 1 && links.some((j) => p.core.has(j))) return -90
    if (!repair && p.stalled && p.need && id !== 'path' && !anchored) return 12
    if (!repair && id === 'path' && ![58, 49].includes(i)) return p.need && end ? -7 : -32
    if (!repair && anchored && !p.need) return -55
  }
  if (repair) return repair
  if (adaptive) {
    if (links.length > 1 && depth > 8 && links.some((j) => p.depth.get(j) < depth - 2)) return -25
    return end && id !== 'path' ? Math.min(3, depth / 5) : 0
  }
  if (end) return 3 + Math.min(15, depth)
  return links.length > 1 ? -10 : 0
}

export function extendChain(p, board, active) {
  if (!p || p.anchored || !active.has(p.boss)) return p
  const depth = depths(board)
  if (depth.get(p.boss) < protectedLength) return p
  return { ...p, depth, anchored: true, restored: depth.get(p.boss) }
}

export function preservesChain(p, board, preview = false) {
  if (!p) return true
  if (
    !preview &&
    p.ready &&
    !p.partial &&
    p.plan.bridge.some((i) => board[i]) &&
    !p.plan.bridge.every((i) => matches(p.plan, board, i))
  )
    return false
  return !p.anchored || depths(board).get(p.boss) >= p.depth.get(p.boss)
}
