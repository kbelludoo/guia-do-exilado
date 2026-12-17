## Instill / Distilled Emotions passive allocations loader (renderer/public/data/anoints.json).

import std/[os, json, strutils, algorithm]

type
  EmotionOil* = object
    id*: string
    nameEn*: string
    namePt*: string

  AnointRecipe* = object
    notable*: string
    oilIndices*: array[3, int]
    oilsText*: string

  InstillCatalog* = object
    oils*: seq[EmotionOil]
    recipes*: seq[AnointRecipe]

proc loadInstillCatalog*(dataDir, lang: string): InstillCatalog =
  let fp = dataDir / "anoints.json"
  if not fileExists(fp): return
  try:
    let j = parseFile(fp)
    if j.hasKey("oils") and j["oils"].kind == JArray:
      for o in j["oils"]:
        result.oils.add(EmotionOil(
          id: if o.hasKey("id"): o["id"].getStr("") else: "",
          nameEn: if o.hasKey("en"): o["en"].getStr("") else: "",
          namePt: if o.hasKey("pt"): o["pt"].getStr("") else: "",
        ))
    if j.hasKey("map") and j["map"].kind == JObject:
      for k, arr in j["map"]:
        if arr.kind != JArray or arr.len < 3: continue
        let prefix = if lang == "pt": "atribui " else: "allocates "
        if not k.startsWith(prefix): continue
        var idxs: array[3, int]
        var names: seq[string]
        for i in 0 .. 2:
          let oi = arr[i].getInt(0)
          idxs[i] = oi
          if oi >= 0 and oi < result.oils.len:
            let nm = if lang == "pt": result.oils[oi].namePt else: result.oils[oi].nameEn
            names.add(nm.replace("Líquida Diluída", "Dil.").replace("Líquida Concentrada", "Conc.").replace("Diluted Liquid ", "").replace("Concentrated Liquid ", ""))
          else:
            names.add("#" & $oi)
        let title = k[prefix.len .. ^1].strip().capitalizeAscii()
        result.recipes.add(AnointRecipe(
          notable: title,
          oilIndices: idxs,
          oilsText: names.join(" + "),
        ))
    result.recipes.sort(proc(a, b: AnointRecipe): int = cmp(a.notable, b.notable))
  except CatchableError:
    discard

proc filterRecipes*(cat: InstillCatalog, query: string): seq[AnointRecipe] =
  let q = query.strip().toLowerAscii()
  if q.len == 0:
    return cat.recipes
  for r in cat.recipes:
    if q in r.notable.toLowerAscii() or q in r.oilsText.toLowerAscii():
      result.add(r)
