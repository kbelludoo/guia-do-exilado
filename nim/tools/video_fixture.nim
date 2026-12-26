import ../src/[poe2_tactical, poe2_kit_ui]
import std/[json, os]
let dir = getAppDir()
writeFile(dir / "kit.html", Poe2KitHtmlPage)
writeFile(dir / "state.json", $(%*{"bossCatalog": allBossAlertsJson()}))
