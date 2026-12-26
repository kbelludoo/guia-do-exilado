// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
// If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
// Rules engine from another project (NOTICE.md). App code stays out of this folder: see ../temple-engine.ts.

import {
  adj,
  afterRun,
  atlasRules,
  atziriDoor as door,
  royalAtRisk,
  canExtendFrom,
  connects,
  eligible,
  lootValue,
  rewardValue,
  totals,
  options,
  place,
  reachable,
  tile,
  turnCards,
  possibleDraws,
  solve,
  future,
} from './engine.mjs'
import { offered } from './rooms.mjs'

const entrance = 76
const gapCost = 10000

function distances(board, costs, start, forward = false) {
  const distance = new Float64Array(81).fill(Infinity)
  const parent = new Int16Array(81).fill(-1)
  const queue = [start]
  distance[start] = costs[start]
  for (let h = 0; h < queue.length; h++) {
    const i = queue[h]
    for (const j of adj[i]) {
      const d = distance[i] + costs[j]
      if (d >= distance[j] || (board[i] && board[j] && !connects(board[i], board[j], i, j))) continue
      const from = board[forward ? i : j]
      if (from && !board[forward ? j : i] && !canExtendFrom(from)) continue
      distance[j] = d
      parent[j] = i
      queue.push(j)
    }
  }
  return { distance, parent }
}

function canFinishAt(board, i, target, needsDoor) {
  const active = reachable(board)
  const near = adj[i].filter((j) => active.has(j))
  return possibleDraws.some((card) => {
    if (!eligible(board, i, card, near, active)) return false
    const connected = reachable(place(board, i, card))
    return (
      connected.has(target) &&
      (!needsDoor || connected.has(door)) &&
      [...active].every((j) => connected.has(j))
    )
  })
}

export function bossRoute(board) {
  const access = board.findIndex((c) => c?.id === 'access')
  const boss = board.findIndex((c) => c?.id === 'architect')
  const target = access >= 0 ? access : boss
  const stage = access >= 0 ? 'atziri' : boss >= 0 ? 'architect' : 'missing'
  const blocked = { stage, target, tiles: [], gaps: [], ready: false, cost: Infinity }
  if (target < 0 || !board[entrance]) return blocked
  const costs = board.map((c, i) => {
    if (!c) return gapCost + 1 + (access < 0 && i === door ? 200 : 0)
    if (i === boss && access >= 0) return 3500
    return c.id === 'path' ? 1 : 15
  })
  const fields = [distances(board, costs, target)]
  let junction = entrance
  let cost = fields[0].distance[entrance]
  if (access >= 0) {
    const fromEntry = distances(board, costs, entrance, true)
    const fromDoor = distances(board, costs, door)
    cost = Infinity
    for (let i = 0; i < 81; i++) {
      const sum = fromEntry.distance[i] + fields[0].distance[i] + fromDoor.distance[i] - 2 * costs[i]
      if (sum < cost) {
        cost = sum
        junction = i
      }
    }
    fields.push(fromEntry, fromDoor)
  }
  if (!Number.isFinite(cost)) return blocked
  const route = new Set()
  for (const { parent } of fields) {
    for (let i = junction; i >= 0; i = parent[i]) route.add(i)
  }
  const tiles = [...route]
  const gaps = tiles.filter((i) => !board[i])
  const detour = gaps.length === 1 && !canFinishAt(board, gaps[0], target, access >= 0)
  return { stage, target, tiles, gaps, ready: !gaps.length, cost, detour }
}

function bonuses(state) {
  return (state.bonuses ??= lootValue(totals(state.board, state.active, state.rules)))
}

function comparePlans(a, b) {
  return (
    a.route.gaps.length - b.route.gaps.length ||
    Number(a.route.detour) - Number(b.route.detour) ||
    a.moves.length - b.moves.length ||
    Number(a.openedEarly) - Number(b.openedEarly) ||
    Number(b.active.has(door)) - Number(a.active.has(door)) ||
    a.stored - b.stored ||
    a.route.cost - b.route.cost ||
    b.rewards - a.rewards ||
    bonuses(b) - bonuses(a)
  )
}

function* placements(state, cards, cap, frontier) {
  const { board, remaining, active } = state
  const seen = new Set()
  const available = []
  for (const index of remaining) {
    const card = cards[index]
    const key = card.id + ':' + card.mask
    if (seen.has(key)) continue
    seen.add(key)
    available.push(index)
  }
  for (const [i, near] of frontier) {
    for (const index of available) {
      const card = cards[index]
      if (!eligible(board, i, card, near, active)) continue
      const b = place(board, i, card, cap)
      const connected = reachable(b)
      if (!connected.has(i) || [...active].some((j) => !connected.has(j))) continue
      const exposed = royalAtRisk(b, connected)
      yield {
        exposed,
        openedEarly: state.openedEarly || exposed,
        board: b,
        active: connected,
        remaining: remaining.filter((n) => n !== index),
        moves: [...state.moves, { index, i }],
        stored: state.stored + Number(!!card.source),
        rewards: rewardValue(b, connected),
        rules: state.rules,
      }
    }
  }
}

function extend(state, cards, cap) {
  const next = []
  for (const candidate of placements(state, cards, cap, options(state.board, state.active))) {
    const { i, index } = candidate.moves.at(-1)
    const path = bossRoute(candidate.board)
    if (!path.tiles.length || path.gaps.length > state.route.gaps.length) continue
    if (candidate.exposed && path.gaps.length > candidate.remaining.length) continue
    const nearby = cards[index].id === 'path' ? path.tiles : path.gaps
    if (!path.tiles.includes(i) && !adj[i].some((j) => nearby.includes(j))) continue
    candidate.route = path
    next.push(candidate)
  }
  return next
}

function moveKey(moves, cards) {
  return moves
    .map(({ index, i }) => cards[index].id + ':' + cards[index].mask + '@' + i)
    .sort()
    .join()
}

function findFinish(start, cards, cap) {
  const { board, active, route, remaining } = start
  if (!route.tiles.length || route.gaps.length > remaining.length) return
  const targets = new Set([route.target])
  if (route.stage === 'atziri') targets.add(door)
  const costs = board.map((c, i) => (active.has(i) ? Infinity : c ? 0 : 1))
  const fields = [...targets]
    .filter((i) => !active.has(i))
    .map((i) => ({
      i,
      distance: distances(board, costs, i).distance,
    }))
  const seen = new Map()
  let budget = 4000
  let best
  function visit(state, left) {
    const goals = fields.filter((g) => !state.active.has(g.i))
    if (!goals.length) {
      const finish = { ...state, route: bossRoute(state.board) }
      if (!best || comparePlans(finish, best) < 0) best = finish
      return
    }
    if (!left) return
    const key = moveKey(state.moves, cards)
    if (seen.get(key) >= left) return
    seen.set(key, left)
    const frontier = [...options(state.board, state.active)]
    const urgent = goals.filter((g) => frontier.every(([i]) => g.distance[i] >= left))
    const distance = (i) => Math.min(...goals.map((g) => g.distance[i]))
    const choices = frontier
      .filter(([i]) => distance(i) <= left && urgent.every((g) => g.distance[i] <= left))
      .sort(([i], [j]) => distance(i) - distance(j))
    for (const next of placements(state, cards, cap, choices)) {
      if (--budget < 0) return
      visit(next, left - 1)
    }
  }
  for (let n = route.gaps.length; n <= remaining.length && budget > 0; n++) {
    visit(start, n)
    if (best) return best
  }
}

function doorDistances(board, access) {
  const isolated = reachable(board, access)
  const costs = board.map((card, i) => {
    if (i === door) return 0
    if (card) return card.id === 'path' && !isolated.has(i) ? 1 : Infinity
    return adj[i].some((j) => isolated.has(j)) ? Infinity : 1
  })
  return distances(board, costs, door).distance
}

function prepareDoor(state, cards, cap) {
  const { board, route, active } = state
  if (active.has(door) || !route.tiles.length || royalAtRisk(board, active)) return
  const beforeConsole = route.stage === 'architect'
  if (beforeConsole && !route.ready) return
  if (!beforeConsole && (state.moves.length || route.target === door)) return
  const distance = beforeConsole
    ? board.map((_, i) => Math.floor(i / 9) + Math.abs(door - (i % 9)))
    : doorDistances(board, route.target)
  while (!state.active.has(door)) {
    let pick
    let closest = Math.min(...[...state.active].map((i) => distance[i]))
    for (const [i, near] of options(state.board, state.active)) {
      if ((beforeConsole && i === door) || distance[i] >= closest) continue
      const index = state.remaining.find(
        (n) => cards[n].id === 'path' && eligible(state.board, i, cards[n], near),
      )
      if (index === undefined) continue
      closest = distance[i]
      pick = { i, index }
    }
    if (!pick) break
    const next = place(state.board, pick.i, cards[pick.index], cap)
    const connected = reachable(next)
    if (royalAtRisk(next, connected)) break
    state.moves.push(pick)
    state.remaining = state.remaining.filter((n) => n !== pick.index)
    state.board = next
    state.active = connected
    state.route = bossRoute(next)
  }
}

function rushReroll(state, count, cap) {
  const { route, board, active } = state
  if (!count || route.ready || !route.tiles.length) return false
  const redraw = { ...state, remaining: possibleDraws.map((_, i) => i) }
  for (const next of placements(redraw, possibleDraws, cap, options(board, active))) {
    const path = bossRoute(next.board)
    if (
      !path.tiles.length ||
      path.gaps.length + Number(path.detour) >= route.gaps.length + Number(route.detour)
    )
      continue
    if (!next.exposed || path.gaps.length < count) return true
  }
  return false
}

function nearbyLoot(state, cards, cap) {
  const { active, board, route, remaining } = state
  if (!route.tiles.length || !remaining.some((n) => !cards[n].source)) return state
  const onRoute = (i) => route.tiles.includes(i)
  const buffsChests = (index) => ['smithy', 'sacrifice'].includes(cards[index].id)
  const chest =
    route.ready &&
    remaining.some(buffsChests) &&
    [...active].some((i) => ['vault', 'reward'].includes(board[i].id) && (onRoute(i) || adj[i].some(onRoute)))
  const stops = new Set()
  const frontier = [...options(board, active)].filter(([i, near]) => {
    if (i === door && route.stage === 'architect') return false
    if (!near.some(onRoute)) return false
    const inactive = adj[i].filter((j) => !active.has(j))
    if (rewardValue(board, inactive)) stops.add(i)
    return chest || stops.has(i)
  })
  if (!frontier.length) return state
  const later = (layout) => bossRoute(afterRun(layout, state.rules).board)
  const baseline = route.ready ? null : later(board)
  let best
  for (const next of placements(state, cards, cap, frontier)) {
    if (next.exposed || next.stored > state.stored) continue
    const { i, index } = next.moves.at(-1)
    if (!stops.has(i) && !buffsChests(index)) continue
    next.route = bossRoute(next.board)
    if (slowsRoute(next.route, route) || (baseline && slowsRoute(later(next.board), baseline))) continue
    if (!best || comparePlans(next, best) < 0) best = next
  }
  return best ?? state
}

function slowsRoute(next, current) {
  return !next.tiles.length || next.cost > current.cost || (next.detour && !current.detour)
}

export function rushPlan(board, hand, inventory, cap = 3, rules = {}) {
  const cards = turnCards(hand, inventory)
  const active = reachable(board)
  const start = {
    board,
    openedEarly: false,
    route: bossRoute(board),
    active,
    moves: [],
    stored: 0,
    rewards: rewardValue(board, active),
    rules,
    remaining: cards.flatMap((c, i) => (offered.includes(c.id) ? [i] : [])),
  }
  let best = start
  const canReroll = !rules.skipReroll && inventory.includes('reroll')
  const exposed = canReroll && royalAtRisk(board, active)
  const bridges = []
  let beam = [best]
  for (
    let depth = 0;
    depth < cards.length && beam.length && !best.route.ready && best.route.tiles.length;
    depth++
  ) {
    const candidates = beam.flatMap((s) => extend(s, cards, cap)).sort(comparePlans)
    const safe = []
    const provisional = []
    const seen = new Set()
    for (const candidate of candidates) {
      const group = candidate.exposed ? provisional : safe
      if (group.length >= 14) continue
      const key = moveKey(candidate.moves, cards)
      if (seen.has(key)) continue
      seen.add(key)
      group.push(candidate)
    }
    if (safe.length && comparePlans(safe[0], best) < 0) best = safe[0]
    if (exposed) bridges.push(...provisional.filter((s) => s.route.gaps.length < start.route.gaps.length))
    beam = safe.concat(provisional)
  }
  if (!best.route.ready) best = findFinish(start, cards, cap) ?? best
  const redrawCount = (s) => s.remaining.filter((n) => n < hand.length).length
  if (!best.route.ready && bridges.length) {
    best =
      bridges.sort(comparePlans).find((s) => {
        const count = redrawCount(s)
        return count >= s.route.gaps.length && rushReroll(s, count, cap)
      }) ?? best
  }
  prepareDoor(best, cards, cap)
  const reroll = canReroll && rushReroll(best, redrawCount(best), cap)
  if (!reroll) best = nearbyLoot(best, cards, cap)
  const result = best.board.slice()
  const spend = []
  for (const { index, i } of best.moves) {
    if (cards[index].source) spend.push({ n: cards[index].source - 1, i })
    result[i] = tile(result[i].id, result[i].t, result[i].mask)
  }
  const skipped = best.remaining.filter((i) => i < hand.length)
  return {
    board: result,
    cards,
    moves: best.moves,
    spend,
    skipped,
    reroll,
    route: best.route,
  }
}

export function calculatePlan(state) {
  const { board, hand, inventory, rush, farm } = state
  const rules = atlasRules(state)
  if (!hand)
    return future(board, farm, { ...rules, used: state.used, architectDefeated: state.architectDefeated })
  if (state.skipReroll) rules.skipReroll = true
  return rush || royalAtRisk(board)
    ? rushPlan(board, hand, inventory, rules.cap, rules)
    : solve(board, hand, inventory, farm, rules)
}
