## GitHub Releases update checker for kbelludoo/guia-do-exilado.

import std/[json, strutils, times]
import win32

const
  CurrentAppVersion* = "0.9.4-nim.7"
  RepoReleasesUrl* = "https://github.com/kbelludoo/guia-do-exilado/releases"
  RepoLatestApiPath = "/repos/kbelludoo/guia-do-exilado/releases/latest"
  UpdateCacheTtlMs = 10'i64 * 60'i64 * 1000'i64

var
  gCachedUpdate: JsonNode = nil
  gCachedAtMs: int64 = 0
  gCachedReleaseUrl: string = RepoReleasesUrl

proc parseVerParts(raw: string): tuple[maj, min, pat, nim: int] =
  var s = raw.strip()
  if s.startsWith("v") or s.startsWith("V"):
    s = s[1 .. ^1]
  var basePart = s
  var suffix = ""
  let dash = s.find('-')
  if dash >= 0:
    basePart = s[0 ..< dash]
    suffix = s[dash + 1 .. ^1].toLowerAscii()
  let nums = basePart.split('.')
  if nums.len >= 1:
    try: result.maj = parseInt(nums[0]) except ValueError: discard
  if nums.len >= 2:
    try: result.min = parseInt(nums[1]) except ValueError: discard
  if nums.len >= 3:
    try: result.pat = parseInt(nums[2]) except ValueError: discard
  if suffix.startsWith("nim."):
    try: result.nim = parseInt(suffix[4 .. ^1]) except ValueError: discard

proc isNewerVersion*(currentVer, latestTag: string): bool =
  let c = parseVerParts(currentVer)
  let l = parseVerParts(latestTag)
  if l.maj != c.maj: return l.maj > c.maj
  if l.min != c.min: return l.min > c.min
  if l.pat != c.pat: return l.pat > c.pat
  l.nim > c.nim

proc checkGithubUpdate*(force = false): JsonNode =
  let nowMs = int64(epochTime() * 1000.0)
  if not force and gCachedUpdate != nil and (nowMs - gCachedAtMs) < UpdateCacheTtlMs:
    return gCachedUpdate

  let hdrs = "Accept: application/vnd.github+json\r\nUser-Agent: GuiaDoExiladoNim/" & CurrentAppVersion & "\r\n"
  let resp = httpRequest("GET", "api.github.com", RepoLatestApiPath, hdrs, "", 7000)
  gCachedAtMs = nowMs

  if resp.statusCode == 404:
    gCachedReleaseUrl = RepoReleasesUrl
    gCachedUpdate = %*{
      "available": false,
      "version": CurrentAppVersion,
      "latestVersion": CurrentAppVersion,
      "releaseUrl": RepoReleasesUrl,
      "state": "up-to-date",
      "notes": "",
    }
    return gCachedUpdate

  if resp.statusCode == 200 and resp.body.len > 0:
    try:
      let j = parseJson(resp.body)
      let tag = j{"tag_name"}.getStr(CurrentAppVersion)
      let url = j{"html_url"}.getStr(RepoReleasesUrl)
      let body = j{"body"}.getStr("")
      let avail = isNewerVersion(CurrentAppVersion, tag)
      gCachedReleaseUrl = if url.startsWith("https://"): url else: RepoReleasesUrl
      gCachedUpdate = %*{
        "available": avail,
        "version": CurrentAppVersion,
        "latestVersion": tag,
        "releaseUrl": gCachedReleaseUrl,
        "state": if avail: "available" else: "up-to-date",
        "notes": if body.len > 800: body[0 ..< 800] else: body,
      }
      return gCachedUpdate
    except CatchableError:
      discard

  gCachedUpdate = %*{
    "available": false,
    "version": CurrentAppVersion,
    "latestVersion": CurrentAppVersion,
    "releaseUrl": gCachedReleaseUrl,
    "state": "error",
    "error": if resp.error.len > 0: resp.error else: "GitHub HTTP " & $resp.statusCode,
  }
  gCachedUpdate

proc openLatestReleasePage*(): bool =
  let url = if gCachedReleaseUrl.startsWith("https://"): gCachedReleaseUrl else: RepoReleasesUrl
  ShellExecuteW(nil, newWideCString("open"), newWideCString(url), nil, nil, SW_SHOW) != nil
