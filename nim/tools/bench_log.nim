import std/[os, strutils]
import ../src/client_log
var counts: array[LogEventKind, int]
let data = readFile(paramStr(1))
for line in data.splitLines():
  if line.len > 0:
    inc counts[parseLogLine(line).kind]
echo counts[leArea], ",", counts[leLevel], ",", counts[leDeath], ",", counts[leNone]
