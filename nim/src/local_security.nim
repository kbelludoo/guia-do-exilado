## Shared guards for the local HTTP servers (WebUI + OBS).
##
## Both servers bind 127.0.0.1 only, but that alone does not stop a web
## page open in the user's browser from probing localhost, nor DNS
## rebinding. Defense in depth applied here:
##   1. per-session random token (CSPRNG) required on sensitive routes;
##   2. Host header must be 127.0.0.1/localhost (anti DNS-rebinding);
##   3. Origin header, when present, must be our own origin (anti-CSRF
##      from arbitrary sites);
##   4. no `Access-Control-Allow-Origin: *` anywhere (same-origin only).

import std/[strutils, sysrand]

proc newSessionToken*(bytes = 24): string =
  ## 192-bit token from the OS CSPRNG (BCryptGenRandom on Windows),
  ## hex encoded so it is safe in URLs and headers.
  var buf = newSeq[byte](bytes)
  if not urandom(buf):
    # CSPRNG failure must not silently degrade to a guessable token.
    raise newException(IOError, "CSPRNG unavailable")
  const Hex = "0123456789abcdef"
  result = newStringOfCap(bytes * 2)
  for b in buf:
    result.add(Hex[int(b shr 4)])
    result.add(Hex[int(b and 0xF)])

proc constantTimeEq*(a, b: string): bool =
  ## Length is not secret (fixed-size tokens); content compare is
  ## constant-time to avoid leaking the token byte by byte.
  if a.len != b.len or a.len == 0:
    return false
  var diff = 0
  for i in 0 ..< a.len:
    diff = diff or (ord(a[i]) xor ord(b[i]))
  diff == 0

proc hostAllowed*(hostHeader: string, port: int): bool =
  ## Accepts only `127.0.0.1`, `localhost` or `[::1]`, with the server
  ## port when a port is present. Anything else (e.g. an attacker
  ## domain rebound to 127.0.0.1) is rejected.
  let h = hostHeader.strip().toLowerAscii()
  if h.len == 0:
    return false
  var name = h
  var portPart = ""
  if h.startsWith("["):
    let close = h.find(']')
    if close < 0: return false
    name = h[0 .. close]
    if close + 1 < h.len:
      if h[close + 1] != ':': return false
      portPart = h[close + 2 .. ^1]
  else:
    let colon = h.rfind(':')
    if colon >= 0:
      name = h[0 ..< colon]
      portPart = h[colon + 1 .. ^1]
  if name notin ["127.0.0.1", "localhost", "[::1]"]:
    return false
  if portPart.len > 0 and portPart != $port:
    return false
  true

proc originAllowed*(originHeader: string, port: int): bool =
  ## Absent Origin (navigations, OBS browser source, curl) is allowed;
  ## the token check is what gates those. A present Origin must be
  ## exactly our own origin.
  let o = originHeader.strip().toLowerAscii()
  if o.len == 0:
    return true
  o in ["http://127.0.0.1:" & $port,
        "http://localhost:" & $port,
        "http://[::1]:" & $port]

proc queryParam*(rawUrl, name: string): string =
  ## Minimal query-string lookup (values we generate are hex, so no
  ## percent-decoding needed; anything else simply won't match).
  let q = rawUrl.find('?')
  if q < 0: return ""
  for pair in rawUrl[q + 1 .. ^1].split('&'):
    let eq = pair.find('=')
    if eq > 0 and pair[0 ..< eq] == name:
      return pair[eq + 1 .. ^1]
  ""

type
  LocalAuthResult* = enum
    laOk, laBadHost, laBadOrigin, laBadToken

proc checkLocalRequest*(hostHeader, originHeader: string, port: int,
                        presentedToken, expectedToken: string): LocalAuthResult =
  if not hostAllowed(hostHeader, port):
    return laBadHost
  if not originAllowed(originHeader, port):
    return laBadOrigin
  if not constantTimeEq(presentedToken, expectedToken):
    return laBadToken
  laOk

proc authStatus*(r: LocalAuthResult): string =
  ## HTTP status line fragment for a rejection. Bad Host/Origin is a
  ## hard 403; missing/wrong token is 401.
  case r
  of laOk: "200 OK"
  of laBadToken: "401 Unauthorized"
  of laBadHost, laBadOrigin: "403 Forbidden"
