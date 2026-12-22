## Robust price estimation for the trade price check (anti price-fixing).
##
## Why not the minimum / plain median of the cheapest listings?
## The search is sorted by price ascending, so the fetched sample is the
## cheapest slice of the market. A handful of fake low listings (price
## fixing: bait that never sells, planted to make sellers underprice)
## owns the minimum and drags a plain median of that slice down.
##
## Algorithm (pure, no I/O, unit-tested with fixtures):
##   1. Normalize every listing to exalted orbs using caller-supplied
##      rates (poe.ninja via EconomyState.priceByName) with an offline
##      fallback table. Unknown currencies are dropped and counted.
##   2. Find the densest price cluster: the window [p, p*1.30] (log-ish
##      scale, so it works from 2 ex to 200 div) containing the most
##      listings; ties go to the higher window, because bait sits below
##      the real market, never above it. The cluster median is the anchor.
##   3. Listings below 60% of the anchor are treated as suspected bait:
##      excluded from the estimate and counted. Listings above 4x the
##      anchor (wrong-variant / troll prices) are excluded too.
##   4. Report median + p25..p75 of the surviving listings, how many
##      were used/discarded, and a suspect-cluster alert when >= 2 bait
##      listings (or >= 15% of the sample) sit far below the anchor.
## With fewer than 5 usable listings there is no statistical basis to
## accuse anyone: everything is kept, `lowConfidence` is set, and the
## median is still reported (never the minimum).

import std/[algorithm, json, math, strutils, tables]

type
  ListingPrice* = object
    amount*: float
    currency*: string ## trade API currency id, e.g. "exalted", "divine"

  PriceEstimate* = object
    ok*: bool
    medianEx*: float      ## suggested price, in exalted orbs
    p25Ex*: float
    p75Ex*: float
    minEx*: float         ## cheapest listing seen (may be bait)
    anchorEx*: float      ## densest-cluster median used as reference
    medianDivine*: float  ## medianEx converted, 0 when rate unknown
    used*: int            ## listings that entered the estimate
    discarded*: int       ## bait + troll + unknown-currency listings
    suspectLow*: int      ## listings far below the anchor (suspected bait)
    suspectCluster*: bool ## enough bait to warn the user
    lowConfidence*: bool  ## sample too small to filter outliers

const
  ClusterWindowRatio = 1.30 ## densest window spans +30% over its floor
  BaitRatio = 0.60          ## below 60% of anchor = suspected bait
  TrollRatio = 4.0          ## above 4x anchor = excluded from range
  MinSampleToFilter = 5

proc currencyKey*(currency: string): string =
  ## Maps trade API currency ids to EconomyState.priceByName keys.
  case currency.strip().toLowerAscii()
  of "exalted", "exalted orb", "exalt": "exalted orb"
  of "divine", "divine orb": "divine orb"
  of "chaos", "chaos orb": "chaos orb"
  of "alch", "alchemy", "orb of alchemy": "orb of alchemy"
  of "vaal", "vaal orb": "vaal orb"
  of "annul", "orb of annulment": "orb of annulment"
  of "regal", "regal orb": "regal orb"
  of "chance", "orb of chance": "orb of chance"
  of "fracturing", "fracturing orb": "fracturing orb"
  of "mirror", "mirror of kalandra": "mirror of kalandra"
  else: currency.strip().toLowerAscii()

proc fallbackRates*(divineInExalted = 120.0): Table[string, float] =
  ## Same offline baseline EconomyState already ships (main.nim), so the
  ## estimate still works before the first poe.ninja fetch. Live rates
  ## passed by the caller always win over these.
  let divRate = if divineInExalted > 0: divineInExalted else: 120.0
  {"exalted orb": 1.0, "divine orb": divRate, "chaos orb": 2.5,
   "orb of alchemy": 0.25, "vaal orb": 0.5}.toTable

proc quantile(sorted: seq[float], q: float): float =
  if sorted.len == 0: return 0.0
  if sorted.len == 1: return sorted[0]
  let pos = q * float(sorted.len - 1)
  let lo = int(floor(pos))
  let hi = min(lo + 1, sorted.len - 1)
  sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - float(lo))

proc estimatePrice*(listings: seq[ListingPrice],
                    rates: Table[string, float]): PriceEstimate =
  var merged = fallbackRates()
  for k, v in rates:
    if v > 0: merged[currencyKey(k)] = v

  var prices: seq[float]
  for ls in listings:
    let rate = merged.getOrDefault(currencyKey(ls.currency), 0.0)
    if ls.amount > 0 and rate > 0:
      prices.add(ls.amount * rate)
    else:
      inc result.discarded
  if prices.len == 0:
    return
  prices.sort()
  result.ok = true
  result.minEx = prices[0]

  if prices.len < MinSampleToFilter:
    result.lowConfidence = true
    result.anchorEx = quantile(prices, 0.5)
    result.used = prices.len
    result.medianEx = result.anchorEx
    result.p25Ex = quantile(prices, 0.25)
    result.p75Ex = quantile(prices, 0.75)
  else:
    # Densest cluster: sliding window over the sorted prices.
    var bestLo, bestHi, bestCount = 0
    var hi = 0
    for lo in 0 ..< prices.len:
      hi = max(hi, lo)
      while hi + 1 < prices.len and
            prices[hi + 1] <= prices[lo] * ClusterWindowRatio:
        inc hi
      let count = hi - lo + 1
      # >= : on ties prefer the higher window (bait clusters sit low).
      if count >= bestCount:
        bestCount = count
        bestLo = lo
        bestHi = hi
    result.anchorEx = quantile(prices[bestLo .. bestHi], 0.5)

    var kept: seq[float]
    for p in prices:
      if p < result.anchorEx * BaitRatio:
        inc result.suspectLow
        inc result.discarded
      elif p > result.anchorEx * TrollRatio:
        inc result.discarded
      else:
        kept.add(p)
    if kept.len == 0: # cannot happen (anchor itself is kept), be safe
      kept = prices
      result.discarded = 0
      result.suspectLow = 0
    result.used = kept.len
    result.medianEx = quantile(kept, 0.5)
    result.p25Ex = quantile(kept, 0.25)
    result.p75Ex = quantile(kept, 0.75)
    result.suspectCluster = result.suspectLow >= 2 or
      float(result.suspectLow) >= 0.15 * float(prices.len)
    result.lowConfidence = kept.len < MinSampleToFilter

  let divRate = merged.getOrDefault("divine orb", 0.0)
  if divRate > 0:
    result.medianDivine = result.medianEx / divRate

proc fmtEx*(v: float): string =
  if v >= 100: formatFloat(v, ffDecimal, 0)
  elif v >= 10: formatFloat(v, ffDecimal, 1)
  else: formatFloat(v, ffDecimal, 2)

proc estimateSummary*(est: PriceEstimate, totalHits: int): string =
  ## One-line PT-BR summary for the HUD/WebUI, replacing "mínimo X".
  if not est.ok:
    return $totalHits & " anúncios encontrados"
  result = $totalHits & " anúncios · mediana " & fmtEx(est.medianEx) &
    " ex (" & fmtEx(est.p25Ex) & "–" & fmtEx(est.p75Ex) & ")"
  if est.suspectCluster:
    result &= " · ⚠ " & $est.suspectLow & " anúncio(s) suspeito(s) muito " &
      "abaixo (possível price fixing)"
  elif est.lowConfidence:
    result &= " · poucos anúncios, estimativa fraca"

proc estimateToJson*(est: PriceEstimate): JsonNode =
  ## Additive fields only; existing response shape is untouched.
  %*{
    "ok": est.ok,
    "medianEx": est.medianEx, "p25Ex": est.p25Ex, "p75Ex": est.p75Ex,
    "minEx": est.minEx, "anchorEx": est.anchorEx,
    "medianDivine": est.medianDivine,
    "used": est.used, "discarded": est.discarded,
    "suspectLow": est.suspectLow, "suspectCluster": est.suspectCluster,
    "lowConfidence": est.lowConfidence,
  }
