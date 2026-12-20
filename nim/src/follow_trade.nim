## Trade site search URL for an item suggested by a followed build ("Minha build" tab and Alt+B card).
## Builds a Trade2 query from the item's name, base and rarity (nothing is read from the game).

import std/[json, strutils]

proc strField(item: JsonNode, key: string): string =
  if item != nil and item.kind == JObject and item.hasKey(key) and item[key].kind == JString:
    item[key].getStr().strip()
  else:
    ""

proc encodeUrlComponent*(s: string): string =
  const Hex = "0123456789ABCDEF"
  for ch in s:
    if ch in {'A'..'Z', 'a'..'z', '0'..'9', '-', '_', '.', '~'}:
      result.add(ch)
    elif ch == ' ':
      result.add("%20")
    else:
      let b = uint8(ord(ch))
      result.add('%')
      result.add(Hex[int(b shr 4)])
      result.add(Hex[int(b and 0xF)])

proc buildFollowItemTradeQuery*(item: JsonNode): JsonNode =
  ## Uniques search by name (+ base); rares, magics and normals by base type + rarity.
  ## A magic item whose base was filled with its full magic name has no base type to search, so it falls back to the term.
  let name = strField(item, "name")
  let base = strField(item, "base")
  let rarity = strField(item, "rarity").toLowerAscii()
  var q = %*{
    "status": {"option": "securable"},
    "stats": [{"type": "and", "filters": []}],
  }
  case rarity
  of "unique":
    if name.len > 0:
      q["name"] = %name
      if base.len > 0 and base != name:
        q["type"] = %base
    elif base.len > 0:
      q["type"] = %base
  of "rare", "magic", "normal":
    if base.len > 0 and (base != name or rarity != "magic"):
      q["type"] = %base
      q["filters"] = %*{"type_filters": {"filters": {"rarity": {"option": rarity}}}}
    elif name.len > 0:
      q["term"] = %name
    elif base.len > 0:
      q["type"] = %base
  else:
    if name.len > 0:
      q["term"] = %name
    elif base.len > 0:
      q["type"] = %base
  %*{"query": q, "sort": {"price": "asc"}}

proc followItemTradeUrl*(item: JsonNode, league, lang: string): string =
  ## Official Trade site link for the item, in the league and language region (/br for pt).
  ## GGG moved the PoE2 trade site to pathofexile2.com on 18/12/2026.
  let lg = if league.strip().len > 0: league.strip() else: "Standard"
  let q = buildFollowItemTradeQuery(item)
  let region = if lang.toLowerAscii().startsWith("pt"): "/br" else: ""
  "https://pathofexile2.com" & region & "/trade/search/poe2/" & encodeUrlComponent(lg) & "?q=" & encodeUrlComponent($q)
