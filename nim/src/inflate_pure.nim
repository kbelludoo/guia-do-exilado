## Pure-Nim RFC 1950 (zlib), RFC 1951 (deflate), and RFC 1952 (gzip) decoder
## plus base64url helper. Zero external C/DLL dependencies.

import std/base64

const
  MaxBits = 15
  LenBases = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
    35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258
  ]
  LenExtra = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
    3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0
  ]
  DistBases = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
    257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577
  ]
  DistExtra = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
    7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13
  ]
  CodeLenOrder = [
    16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15
  ]

type
  BitReader = object
    data: seq[byte]
    pos: int
    bitBuf: uint64
    bitCnt: int

  HuffTable = object
    counts: array[MaxBits + 1, int]
    symbols: seq[int]

proc newBitReader(src: openArray[byte], startPos = 0): BitReader =
  result.data = @src
  result.pos = startPos

proc ensureBits(br: var BitReader, n: int) =
  while br.bitCnt < n and br.pos < br.data.len:
    br.bitBuf = br.bitBuf or (uint64(br.data[br.pos]) shl br.bitCnt)
    inc br.pos
    br.bitCnt += 8

proc readBits(br: var BitReader, n: int): int =
  if n == 0: return 0
  br.ensureBits(n)
  if br.bitCnt < n:
    raise newException(ValueError, "inflate: unexpected end of bitstream")
  result = int(br.bitBuf and ((1'u64 shl n) - 1'u64))
  br.bitBuf = br.bitBuf shr n
  br.bitCnt -= n

proc alignByte(br: var BitReader) =
  let skip = br.bitCnt and 7
  if skip > 0:
    br.bitBuf = br.bitBuf shr skip
    br.bitCnt -= skip

proc buildHuffman(lengths: openArray[int]): HuffTable =
  for len in lengths:
    if len < 0 or len > MaxBits:
      raise newException(ValueError, "inflate: invalid code length")
    if len > 0:
      inc result.counts[len]
  var offs: array[MaxBits + 1, int]
  var total = 0
  for bits in 1 .. MaxBits:
    offs[bits] = total
    total += result.counts[bits]
  result.symbols = newSeq[int](total)
  for sym, len in lengths:
    if len > 0:
      result.symbols[offs[len]] = sym
      inc offs[len]

proc decodeSymbol(br: var BitReader, ht: HuffTable): int =
  var code = 0
  var first = 0
  var index = 0
  for bits in 1 .. MaxBits:
    br.ensureBits(1)
    if br.bitCnt < 1:
      raise newException(ValueError, "inflate: truncated huffman code")
    code = code or int(br.bitBuf and 1'u64)
    br.bitBuf = br.bitBuf shr 1
    dec br.bitCnt
    let count = ht.counts[bits]
    if code - count < first:
      return ht.symbols[index + (code - first)]
    index += count
    first = (first + count) shl 1
    code = code shl 1
  raise newException(ValueError, "inflate: invalid huffman code")

proc fixedLitLenTable(): HuffTable =
  var lengths = newSeq[int](288)
  for i in 0 .. 143: lengths[i] = 8
  for i in 144 .. 255: lengths[i] = 9
  for i in 256 .. 279: lengths[i] = 7
  for i in 280 .. 287: lengths[i] = 8
  buildHuffman(lengths)

proc fixedDistTable(): HuffTable =
  var lengths = newSeq[int](32)
  for i in 0 .. 31: lengths[i] = 5
  buildHuffman(lengths)

proc decodeDynamicTables(br: var BitReader): tuple[litLen, dist: HuffTable] =
  let hlit = br.readBits(5) + 257
  let hdist = br.readBits(5) + 1
  let hclen = br.readBits(4) + 4
  if hlit > 286 or hdist > 30:
    raise newException(ValueError, "inflate: invalid dynamic table sizes")

  var clLens: array[19, int]
  for i in 0 ..< hclen:
    clLens[CodeLenOrder[i]] = br.readBits(3)
  let clTable = buildHuffman(clLens)

  let totalCodes = hlit + hdist
  var lengths = newSeq[int](totalCodes)
  var i = 0
  while i < totalCodes:
    let sym = br.decodeSymbol(clTable)
    if sym < 16:
      lengths[i] = sym
      inc i
    elif sym == 16:
      if i == 0:
        raise newException(ValueError, "inflate: repeat length with no previous symbol")
      let rep = br.readBits(2) + 3
      if i + rep > totalCodes:
        raise newException(ValueError, "inflate: repeat length overflow")
      let prev = lengths[i - 1]
      for _ in 0 ..< rep:
        lengths[i] = prev
        inc i
    elif sym == 17:
      let rep = br.readBits(3) + 3
      if i + rep > totalCodes:
        raise newException(ValueError, "inflate: zero repeat overflow")
      i += rep
    elif sym == 18:
      let rep = br.readBits(7) + 11
      if i + rep > totalCodes:
        raise newException(ValueError, "inflate: long zero repeat overflow")
      i += rep
    else:
      raise newException(ValueError, "inflate: bad code length symbol")

  result.litLen = buildHuffman(lengths[0 ..< hlit])
  result.dist = buildHuffman(lengths[hlit ..< totalCodes])

proc inflateRaw*(src: openArray[byte], maxOut = 20 * 1024 * 1024): string =
  if src.len == 0:
    raise newException(ValueError, "inflate: empty input")
  var br = newBitReader(src, 0)
  var outBuf: seq[byte] = @[]
  var fixedLit: HuffTable
  var fixedDist: HuffTable
  var hasFixed = false

  while true:
    let bfinal = br.readBits(1)
    let btype = br.readBits(2)

    if btype == 0:
      br.alignByte()
      let len = br.readBits(16)
      let nlen = br.readBits(16)
      if (len xor 0xFFFF) != nlen:
        raise newException(ValueError, "inflate: stored block length mismatch")
      if outBuf.len + len > maxOut:
        raise newException(ValueError, "inflate: output exceeds max size")
      for _ in 0 ..< len:
        outBuf.add(byte(br.readBits(8)))
    elif btype == 1 or btype == 2:
      var litTab: HuffTable
      var distTab: HuffTable
      if btype == 1:
        if not hasFixed:
          fixedLit = fixedLitLenTable()
          fixedDist = fixedDistTable()
          hasFixed = true
        litTab = fixedLit
        distTab = fixedDist
      else:
        let dyn = br.decodeDynamicTables()
        litTab = dyn.litLen
        distTab = dyn.dist

      while true:
        let sym = br.decodeSymbol(litTab)
        if sym < 256:
          if outBuf.len >= maxOut:
            raise newException(ValueError, "inflate: output exceeds max size")
          outBuf.add(byte(sym))
        elif sym == 256:
          break
        elif sym <= 285:
          let lIdx = sym - 257
          let matchLen = LenBases[lIdx] + br.readBits(LenExtra[lIdx])
          let dSym = br.decodeSymbol(distTab)
          if dSym > 29:
            raise newException(ValueError, "inflate: invalid distance symbol")
          let dist = DistBases[dSym] + br.readBits(DistExtra[dSym])
          if dist <= 0 or dist > outBuf.len:
            raise newException(ValueError, "inflate: distance before start of output")
          if outBuf.len + matchLen > maxOut:
            raise newException(ValueError, "inflate: output exceeds max size")
          var srcIdx = outBuf.len - dist
          for _ in 0 ..< matchLen:
            outBuf.add(outBuf[srcIdx])
            inc srcIdx
        else:
          raise newException(ValueError, "inflate: invalid literal/length symbol")
    else:
      raise newException(ValueError, "inflate: reserved block type 3")

    if bfinal == 1:
      break

  result = newString(outBuf.len)
  if outBuf.len > 0:
    copyMem(addr result[0], unsafeAddr outBuf[0], outBuf.len)

proc toByteSeq(s: string): seq[byte] =
  result = newSeq[byte](s.len)
  if s.len > 0:
    copyMem(addr result[0], unsafeAddr s[0], s.len)

proc inflateZlib*(src: string, maxOut = 20 * 1024 * 1024): string =
  if src.len < 6:
    raise newException(ValueError, "inflateZlib: input too short")
  let cmf = uint8(src[0])
  let flg = uint8(src[1])
  if (cmf and 0x0F'u8) != 8'u8:
    raise newException(ValueError, "inflateZlib: unsupported compression method")
  if (cmf shr 4) > 7'u8:
    raise newException(ValueError, "inflateZlib: invalid window size")
  if ((uint16(cmf) shl 8) or uint16(flg)) mod 31'u16 != 0'u16:
    raise newException(ValueError, "inflateZlib: header check failed")
  var offset = 2
  if (flg and 0x20'u8) != 0'u8:
    if src.len < 10:
      raise newException(ValueError, "inflateZlib: truncated preset dictionary")
    offset += 4
  let raw = src.toByteSeq()
  inflateRaw(raw.toOpenArray(offset, raw.high - 4), maxOut)

proc inflateGzip*(src: string, maxOut = 512 * 1024): string =
  if src.len < 18:
    raise newException(ValueError, "inflateGzip: input too short")
  if uint8(src[0]) != 0x1F'u8 or uint8(src[1]) != 0x8B'u8 or uint8(src[2]) != 0x08'u8:
    raise newException(ValueError, "inflateGzip: invalid gzip header")
  let flg = uint8(src[3])
  var pos = 10
  if (flg and 0x04'u8) != 0'u8: # FEXTRA
    if pos + 2 > src.len:
      raise newException(ValueError, "inflateGzip: truncated FEXTRA")
    let xlen = int(uint8(src[pos])) or (int(uint8(src[pos + 1])) shl 8)
    pos += 2 + xlen
  if (flg and 0x08'u8) != 0'u8: # FNAME
    while pos < src.len and src[pos] != '\0': inc pos
    inc pos
  if (flg and 0x10'u8) != 0'u8: # FCOMMENT
    while pos < src.len and src[pos] != '\0': inc pos
    inc pos
  if (flg and 0x02'u8) != 0'u8: # FHCRC
    pos += 2
  if pos >= src.len - 8:
    raise newException(ValueError, "inflateGzip: truncated gzip body")
  let raw = src.toByteSeq()
  inflateRaw(raw.toOpenArray(pos, raw.high - 8), maxOut)

proc base64UrlDecode*(s: string): string =
  var clean = newStringOfCap(s.len)
  for ch in s:
    if ch in {' ', '\t', '\r', '\n'}:
      continue
    elif ch == '-':
      clean.add('+')
    elif ch == '_':
      clean.add('/')
    elif ch in {'A'..'Z', 'a'..'z', '0'..'9', '+', '/', '='}:
      clean.add(ch)
    else:
      raise newException(ValueError, "base64UrlDecode: invalid character")
  if clean.len == 0:
    raise newException(ValueError, "base64UrlDecode: empty input")
  let rem = clean.len mod 4
  if rem != 0:
    for _ in 0 ..< (4 - rem):
      clean.add('=')
  decode(clean)
