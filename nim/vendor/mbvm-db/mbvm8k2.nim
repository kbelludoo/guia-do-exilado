## MBVM8K2 Binary Container Codec in pure Nim
## Follows wire rules: 128-byte header, CRC32C, Little-Endian, 8-byte aligned sections.
## Supports zero-copy memory-mapped reading and zero-allocation traversal.

import std/[memfiles, streams, tables]
import csr

const
  MagicMBVM8K2* = ['M', 'B', 'V', 'M', '8', 'K', '2', '\0']
  HeaderSize* = 128

type
  Mbvm8k2Header* {.packed.} = object
    magic*: array[8, char]
    major*: uint16
    minor*: uint16
    headerSize*: uint32
    flags*: uint32
    sectionCount*: uint32
    directoryOffset*: uint64
    fileLength*: uint64
    symbolCount*: uint64
    fileSha256*: array[32, uint8]
    producerFingerprint*: array[32, uint8]
    reserved*: array[16, uint8]

  SectionType* = enum
    SecStrings = 1
    SecSymbols = 2
    SecOutOffsets = 3
    SecOutEdges = 4
    SecInOffsets = 5
    SecInEdgeIds = 6
    SecBytecode = 7

  SectionEntry* {.packed.} = object
    id*: uint32
    flags*: uint32
    offset*: uint64
    length*: uint64
    itemCount*: uint64
    itemWidth*: uint32
    reservedA*: uint32
    crc32c*: uint32
    reservedB*: uint32

  SymbolEntry* = object
    id*: int32
    name*: string
    pkg*: string
    kind*: string
    signature*: string
    fields*: seq[string]

  Mbvm8k2File* = object
    mf*: MemFile
    header*: ptr Mbvm8k2Header
    sections*: Table[uint32, SectionEntry]

# --- CRC32C (Castagnoli 0x82F63B78) ---

proc crc32c*(data: openArray[byte], initial: uint32 = 0): uint32 =
  var c = initial xor 0xFFFF_FFFF'u32
  for b in data:
    c = c xor b.uint32
    for _ in 0 ..< 8:
      if (c and 1'u32) != 0:
        c = (c shr 1) xor 0x82F6_3B78'u32
      else:
        c = c shr 1
  return c xor 0xFFFF_FFFF'u32

# --- File Reading / MMAP ---

proc openMbvm8k2*(filePath: string): Mbvm8k2File =
  result.mf = memfiles.open(filePath, mode = fmRead)
  if result.mf.size < HeaderSize:
    result.mf.close()
    raise newException(IOError, "Arquivo menor que o cabeçalho MBVM8K2")

  result.header = cast[ptr Mbvm8k2Header](result.mf.mem)
  if result.header.magic != MagicMBVM8K2:
    result.mf.close()
    raise newException(ValueError, "Magic inválido no arquivo MBVM8K2")

  if result.header.major != 2:
    result.mf.close()
    raise newException(ValueError, "Versão maior incompatível (esperado 2)")

  let dirOffset = result.header.directoryOffset.int
  let secCount = result.header.sectionCount.int
  let entrySize = sizeof(SectionEntry)

  result.sections = initTable[uint32, SectionEntry]()
  for i in 0 ..< secCount:
    let entryPtr = cast[ptr SectionEntry](cast[uint](result.mf.mem) + uint(dirOffset + (i * entrySize)))
    result.sections[entryPtr.id] = entryPtr[]

proc close*(f: var Mbvm8k2File) =
  if f.mf.mem != nil:
    f.mf.close()
    f.mf.mem = nil

# --- Deserialization ---

proc loadMbvm8k2*(filePath: string): tuple[symbols: seq[SymbolEntry], graph: CSRGraph] =
  var f = openMbvm8k2(filePath)
  defer: f.close()

  let baseAddr = cast[uint](f.mf.mem)

  # 1. Read Strings Table
  var stringPool: seq[string] = @[]
  if f.sections.hasKey(SecStrings.uint32):
    let sec = f.sections[SecStrings.uint32]
    var offset = baseAddr + uint(sec.offset)
    let endOffset = offset + uint(sec.length)
    if sec.itemCount > 0:
      stringPool = newSeqOfCap[string](sec.itemCount.int)
      while offset < endOffset and stringPool.len < sec.itemCount.int:
        let strLen = cast[ptr uint32](offset)[]
        offset += 4
        var s = newString(strLen.int)
        if strLen > 0:
          copyMem(addr s[0], cast[pointer](offset), strLen.int)
          offset += strLen
        stringPool.add(s)

  # 2. Read Symbols
  var symbols: seq[SymbolEntry] = @[]
  if f.sections.hasKey(SecSymbols.uint32):
    let sec = f.sections[SecSymbols.uint32]
    var offset = baseAddr + uint(sec.offset)
    let endOffset = offset + uint(sec.length)
    symbols = newSeqOfCap[SymbolEntry](sec.itemCount.int)
    while offset < endOffset and symbols.len < sec.itemCount.int:
      let symId = cast[ptr int32](offset)[]
      offset += 4
      let nameIdx = cast[ptr uint32](offset)[].int
      offset += 4
      let pkgIdx = cast[ptr uint32](offset)[].int
      offset += 4
      let kindIdx = cast[ptr uint32](offset)[].int
      offset += 4
      let sigIdx = cast[ptr uint32](offset)[].int
      offset += 4
      let fieldCount = cast[ptr uint32](offset)[].int
      offset += 4
      var fields: seq[string] = @[]
      for _ in 0 ..< fieldCount:
        let fIdx = cast[ptr uint32](offset)[].int
        offset += 4
        if fIdx >= 0 and fIdx < stringPool.len:
          fields.add(stringPool[fIdx])
        else:
          fields.add("")

      let name = if nameIdx >= 0 and nameIdx < stringPool.len: stringPool[nameIdx] else: ""
      let pkg = if pkgIdx >= 0 and pkgIdx < stringPool.len: stringPool[pkgIdx] else: ""
      let kind = if kindIdx >= 0 and kindIdx < stringPool.len: stringPool[kindIdx] else: ""
      let sig = if sigIdx >= 0 and sigIdx < stringPool.len: stringPool[sigIdx] else: ""

      symbols.add(SymbolEntry(
        id: symId,
        name: name,
        pkg: pkg,
        kind: kind,
        signature: sig,
        fields: fields
      ))

  # 3. Read CSR rowOffsets
  var rowOffsets: seq[int32] = @[]
  var nodeCount = 0
  if f.sections.hasKey(SecOutOffsets.uint32):
    let sec = f.sections[SecOutOffsets.uint32]
    let count = sec.itemCount.int
    rowOffsets = newSeq[int32](count)
    if count > 0:
      copyMem(addr rowOffsets[0], cast[pointer](baseAddr + uint(sec.offset)), count * sizeof(int32))
      nodeCount = count - 1

  # 4. Read CSR colIndices & relTypes
  var colIndices: seq[int32] = @[]
  var relTypes: seq[RelationType] = @[]
  var edgeCount = 0
  if f.sections.hasKey(SecOutEdges.uint32):
    let sec = f.sections[SecOutEdges.uint32]
    edgeCount = sec.itemCount.int
    colIndices = newSeq[int32](edgeCount)
    relTypes = newSeq[RelationType](edgeCount)
    let edgeBase = baseAddr + uint(sec.offset)
    if edgeCount > 0:
      copyMem(addr colIndices[0], cast[pointer](edgeBase), edgeCount * sizeof(int32))
      let relOffset = edgeBase + uint(edgeCount * sizeof(int32))
      copyMem(addr relTypes[0], cast[pointer](relOffset), edgeCount * sizeof(uint8))

  var graph = CSRGraph(
    rowOffsets: rowOffsets,
    colIndices: colIndices,
    relTypes: relTypes,
    nodeCount: nodeCount,
    edgeCount: edgeCount
  )

  return (symbols, graph)

# --- Serialization ---

proc saveMbvm8k2*(filePath: string, symbols: openArray[SymbolEntry], graph: CSRGraph) =
  var fs = newFileStream(filePath, fmWrite)
  if fs == nil:
    raise newException(IOError, "Não foi possível abrir o arquivo para escrita: " & filePath)
  defer: fs.close()

  # 1. Deduplicate & Intern Strings
  var stringTable = initTable[string, uint32]()
  var stringPool: seq[string] = @[]

  proc intern(s: string): uint32 =
    if stringTable.hasKey(s):
      return stringTable[s]
    let idx = stringPool.len.uint32
    stringTable[s] = idx
    stringPool.add(s)
    return idx

  # Pre-intern symbols
  var symbolData: seq[uint32] = @[] # Packed representation
  for sym in symbols:
    let nIdx = intern(sym.name)
    let pIdx = intern(sym.pkg)
    let kIdx = intern(sym.kind)
    let sIdx = intern(sym.signature)
    var fieldIndices: seq[uint32] = @[]
    for f in sym.fields:
      fieldIndices.add(intern(f))

    symbolData.add(cast[uint32](sym.id))
    symbolData.add(nIdx)
    symbolData.add(pIdx)
    symbolData.add(kIdx)
    symbolData.add(sIdx)
    symbolData.add(fieldIndices.len.uint32)
    for fi in fieldIndices:
      symbolData.add(fi)

  # Placeholder Header
  var header = Mbvm8k2Header()
  header.magic = MagicMBVM8K2
  header.major = 2
  header.minor = 0
  header.headerSize = HeaderSize
  header.symbolCount = symbols.len.uint64
  let fp = "MBVM-DB Nim Core v2.2 (ORC)"
  for i in 0 ..< min(32, fp.len):
    header.producerFingerprint[i] = uint8(fp[i])

  fs.writeData(addr header, HeaderSize)

  var sections: seq[SectionEntry] = @[]

  proc writePaddedSection(secId: SectionType, data: openArray[byte], itemCount: int, itemWidth: int) =
    let pos = fs.getPosition().uint64
    var crc = crc32c(data)
    if data.len > 0:
      fs.writeData(unsafeAddr data[0], data.len)

    # 8-byte alignment padding
    let pad = (8 - (data.len mod 8)) mod 8
    if pad > 0:
      var zeros: array[8, byte]
      fs.writeData(addr zeros[0], pad)

    sections.add(SectionEntry(
      id: secId.uint32,
      flags: 0,
      offset: pos,
      length: data.len.uint64,
      itemCount: itemCount.uint64,
      itemWidth: itemWidth.uint32,
      reservedA: 0,
      crc32c: crc,
      reservedB: 0
    ))

  # Section 1: Strings
  var strBytes: seq[byte] = @[]
  for s in stringPool:
    let l = s.len.uint32
    let lBytes = cast[array[4, byte]](l)
    for b in lBytes: strBytes.add(b)
    for c in s: strBytes.add(byte(c))
  writePaddedSection(SecStrings, strBytes, stringPool.len, 0)

  # Section 2: Symbols
  var symBytes = newSeq[byte](symbolData.len * 4)
  if symbolData.len > 0:
    copyMem(addr symBytes[0], addr symbolData[0], symBytes.len)
  writePaddedSection(SecSymbols, symBytes, symbols.len, 0)

  # Section 3: CSR OutOffsets
  var offsetBytes = newSeq[byte](graph.rowOffsets.len * 4)
  if graph.rowOffsets.len > 0:
    copyMem(addr offsetBytes[0], unsafeAddr graph.rowOffsets[0], offsetBytes.len)
  writePaddedSection(SecOutOffsets, offsetBytes, graph.rowOffsets.len, 4)

  # Section 4: CSR OutEdges (colIndices + relTypes)
  var edgeBytes = newSeq[byte](graph.colIndices.len * 4 + graph.relTypes.len)
  if graph.colIndices.len > 0:
    copyMem(addr edgeBytes[0], unsafeAddr graph.colIndices[0], graph.colIndices.len * 4)
    copyMem(addr edgeBytes[graph.colIndices.len * 4], unsafeAddr graph.relTypes[0], graph.relTypes.len)
  writePaddedSection(SecOutEdges, edgeBytes, graph.edgeCount, 5)

  # Write Section Directory
  let dirOffset = fs.getPosition().uint64
  for sec in sections:
    var s = sec
    fs.writeData(addr s, sizeof(s))

  let totalLen = fs.getPosition().uint64

  # Update Header
  header.sectionCount = sections.len.uint32
  header.directoryOffset = dirOffset
  header.fileLength = totalLen
  fs.setPosition(0)
  fs.writeData(addr header, HeaderSize)
