## Vendor & stash regex presets (PT-BR and English) aligned with regex-library.ts.

import std/[os, json, strutils]

type
  RegexPreset* = object
    id*: string
    category*: string
    name*: string
    desc*: string
    patternEn*: string
    patternPt*: string

proc patternForLang*(p: RegexPreset, lang: string): string =
  if lang == "pt" and p.patternPt.len > 0: p.patternPt
  elif p.patternEn.len > 0: p.patternEn
  else: p.patternPt

proc builtinPresets*(): seq[RegexPreset] =
  @[
    RegexPreset(
      id: "lib-ms",
      category: "Essenciais",
      name: "Botas com Velocidade de Movimento (MS)",
      desc: "Filtra botas com movement speed nos vendedores.",
      patternEn: "\"s: boo\" \"movement speed\"",
      patternPt: "\"m: bo\" \"velocidade de movimento\"",
    ),
    RegexPreset(
      id: "lib-ms-20",
      category: "Essenciais",
      name: "Botas com 20%+ Movement Speed",
      desc: "Apenas botas com 20% a 35% de velocidade de movimento.",
      patternEn: "\"s: boo\" \"(2\\d|3\\d)% increased movement speed\"",
      patternPt: "\"m: bo\" \"velocidade de movimento aumentada em (2\\d|3\\d)%\"",
    ),
    RegexPreset(
      id: "lib-res",
      category: "Essenciais",
      name: "Resistências Elementais",
      desc: "Fogo, gelo, raio ou todas as resistências elementais.",
      patternEn: "\"(fire|cold|lightning) res|all elemental res\"",
      patternPt: "\"resistência a dano de (fogo|frio|elétrico)|todas as resistências\"",
    ),
    RegexPreset(
      id: "lib-chaosres",
      category: "Essenciais",
      name: "Resistência a Caos",
      desc: "Itens com resistência a dano de caos.",
      patternEn: "\"chaos resistance\"",
      patternPt: "\"resistência a dano de caos\"",
    ),
    RegexPreset(
      id: "lib-phys-wep",
      category: "Armas",
      name: "Arma de Ataque Físico / Elemental",
      desc: "Dano físico/elemental, attack speed ou +nível de skills.",
      patternEn: "\"adds .* physical|increased physical|attack speed|level of all .* skills\"",
      patternPt: "\"adiciona .* dano físico|dano físico aumentado|velocidade de ataque|nível de todas\"",
    ),
    RegexPreset(
      id: "lib-spell-wep",
      category: "Armas",
      name: "Varinha / Cajado / Foco de Spell",
      desc: "Spell damage, cast speed ou +nível de spell skills.",
      patternEn: "\"spell damage|cast speed|level of all spell\"",
      patternPt: "\"dano mágico|velocidade de conjuração|nível de todas as habilidades mágicas\"",
    ),
    RegexPreset(
      id: "lib-spirit",
      category: "Essenciais",
      name: "Itens com Spirit (Espírito)",
      desc: "Cetros, amuletos e peitorais com Spirit extra.",
      patternEn: "\"to spirit\"",
      patternPt: "\"ao espírito\"",
    ),
    RegexPreset(
      id: "lib-sockets",
      category: "Vendedor",
      name: "Sockets / Qualidade (Reciclagem)",
      desc: "Itens com encaixes ou qualidade para desmontar na bancada.",
      patternEn: "\"sockets|quality\"",
      patternPt: "\"encaixes|qualidade\"",
    ),
    RegexPreset(
      id: "lib-waystone-safe",
      category: "Mapas",
      name: "Waystones com Rarity / Pack Size",
      desc: "Destaca waystones boas para farmar.",
      patternEn: "\"rarity|pack size|quantity\"",
      patternPt: "\"raridade|tamanho de grupos|quantidade\"",
    ),
  ]

proc loadRegexPresets*(dataDir: string): seq[RegexPreset] =
  result = builtinPresets()
  let regexDir = dataDir / "regex"
  if not dirExists(regexDir):
    return
  # Also inspect available regex data files count for verification/search
  for kind, path in walkDir(regexDir):
    if kind == pcFile and path.endsWith(".json"):
      try:
        let node = parseFile(path)
        if node.kind == JObject and node.hasKey("bases") and node["bases"].len > 0:
          discard
      except CatchableError:
        discard

proc filterPresets*(presets: seq[RegexPreset], query: string): seq[RegexPreset] =
  let q = query.strip().toLowerAscii()
  if q.len == 0:
    return presets
  for p in presets:
    if q in p.name.toLowerAscii() or q in p.desc.toLowerAscii() or q in p.category.toLowerAscii():
      result.add(p)
