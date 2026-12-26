import std/[json, os]
import ../src/poe2_ai_advisor
ensureAdvisorInit(gAdvisor, getCurrentDir())
doAssert gAdvisor.nnue.loaded
let req = parseJson(stdin.readAll())
echo gAdvisor.compareItemsAdvisor(req["itemA"].getStr, req["itemB"].getStr, 64)
