import std/[os, tempfiles, strutils]
import ../src/client_log

const level = "2026/12/14 01:40:36 160 [INFO Client 1] : Hero (Monk) is now level "
proc appendLine(path, line: string) =
  let f = open(path, fmAppend)
  defer: f.close()
  f.write(line)

proc regression() =
  let (file, path) = createTempFile("guia-log-", ".txt")
  file.close()
  defer: removeFile(path)
  for ending in ["\n", "\r\n"]:
    writeFile(path, level & "14" & ending)
    var watcher = initWatcher(path)
    let initial = watcher.poll()
    doAssert initial.len == 1 and initial[0].initial and initial[0].level == 14
    appendLine(path, level & "15" & ending)
    let live = watcher.poll()
    doAssert live.len == 1 and live[0].level == 15 and not live[0].initial
    doAssert watcher.poll().len == 0
  for prefix in ["", level & "14\n"]:
    writeFile(path, prefix & level.split("Hero")[0] & "Jo\xC3")
    var watcher = initWatcher(path)
    discard watcher.poll()
    appendLine(path, "\xA3o (Monk) is now level 16\n")
    let event = watcher.poll()
    doAssert event.len == 1 and event[0].character == "Jo\xC3\xA3o" and event[0].level == 16

regression()
echo "OK LF, CRLF, partial UTF-8"
