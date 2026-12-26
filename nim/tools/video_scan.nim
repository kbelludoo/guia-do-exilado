import std/[os, json, strutils, tables, math, editdistance]
import ../src/screen_scanner

const aliases = [
  ("geonor","g1_15"), ("candlemass","g1_15"), ("candlemass the living rite","g1_15"),
  ("king in the mists","g1_12"), ("rei nas névoas","g1_12"),
  ("the executioner","g1_13_2"), ("o carrasco","g1_13_2"),
  ("balbala","g2_2"), ("zalmarath","g2_7"), ("jamanra","g2_12"),
  ("ignagduk","g3_7"), ("napuatzi","g3_14"), ("doryani","g3_17"),
  ("xesht","xesht"), ("olroth","olroth"), ("zarokh","zarokh"),
  ("the bloated miller","miller"), ("the devourer","devourer")]
proc norm(s:string):string =
  for c in s.toLowerAscii:
    if c in {'a'..'z','0'..'9'}: result.add c
proc similar(a,b:string):bool =
  let x=norm(a)
  let y=norm(b)
  y.len>=6 and abs(x.len-y.len)<=y.len div 5 and editDistanceAscii(x,y)<=y.len div 5
proc classify*(lines:seq[OcrLineBox], w,h:int, quests:JsonNode):JsonNode =
  var boss, area, quest:string
  var inv=false
  var coins:seq[string]
  for line in lines:
    let x=float(line.x+line.w div 2)/float(w)
    let y=float(line.y+line.h div 2)/float(h)
    let t=norm(line.text)
    if x>0.32 and x<0.68 and y<0.17:
      for (key,id) in aliases:
        if norm(key) in t and t.len<=42:
          boss=line.text
          area=id
          break
    if x>0.65 and y<0.22 and (similar(t,"inventory") or similar(t,"inventario")): inv=true
    if x>0.68 and y>0.15 and y<0.65:
      for q in quests:
        if similar(t,q{"name"}.getStr) or similar(t,q{"namePt"}.getStr):
          quest=q{"name"}.getStr
          break
    for coin in ["Exalted Orb","Divine Orb","Chaos Orb","Orb of Alchemy","Orb of Augmentation","Regal Orb","Vaal Orb","Orb of Transmutation","Orbe Exaltado","Orbe Divino","Orbe do Caos"]:
      if t==norm(coin) and coin notin coins: coins.add coin
  %*{"boss":boss,"area":area,"quest":quest,"inventory":inv,"coins":coins}
proc gridCoins*(pixels:seq[uint8],w,h:int,root:string):JsonNode =
  result=newJArray()
  var sigs:seq[IconSig]
  var weights=initTable[string,float]()
  for file in walkFiles(root/"currency-*.png"):
    let img=decodePngRgba(readFile(file))
    if not img.ok: continue
    let id=splitFile(file).name[9..^1]
    sigs.add IconSig(name:id,id:id,thumb:computeThumb16(img.rgba,img.w,img.h,0,0,img.w,img.h,isBgra=false))
    weights[id]=1.0 # scanner requires a positive weight; never display a valuation
  for it in scanInventoryBgra(pixels,w,h,sigs,weights,1.0,maxDist=19.0):
    result.add %*{"id":it.name,"row":it.row+1,"col":it.col+1,"distance":round(it.dist,1)}
when isMainModule:
  when defined(windows):
    proc setMode(fd, mode:cint):cint {.importc:"_setmode",header:"<io.h>".}
    discard setMode(0,0x8000)
  let raw=stdin.readAll()
  let img=decodePngRgba(raw)
  if not img.ok or img.w!=1280 or img.h!=720:
    echo $(%*{"lines":[],"coins":[],"error":"PNG inválido","bytes":raw.len})
    quit(0)
  var pixels=img.rgba
  for i in countup(0,pixels.high,4):swap(pixels[i],pixels[i+2])
  let quests=parseFile("renderer/public/data/quests.json")["quests"]
  var lines:seq[OcrLineBox]
  for (x,y,w,h) in [(370,0,540,110),(862,0,418,455)]:
    let sub=cropBgraRect(pixels,img.w,img.h,x,y,w,h)
    let prep=preprocessBgraForOcr(sub,w,h,3)
    for b in runWindowsOcrLines(prep.bgra,prep.w,prep.h,0,0):
      lines.add OcrLineBox(text:b.text,x:x+b.x div 3,y:y+b.y div 3,w:b.w div 3,h:b.h div 3)
  var res=classify(lines,img.w,img.h,quests)
  res["lines"] = %lines
  if res["inventory"].getBool:
    res["cells"]=gridCoins(pixels,img.w,img.h,"renderer/public/icons/ninja")
  echo res

