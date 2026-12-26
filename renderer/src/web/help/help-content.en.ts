import type { HelpSection } from './help-types';

export const HELP_EN: HelpSection[] = [
  {
    id: 'inicio',
    icon: 'compass',
    title: 'Getting started',
    short: 'Connect the app to the game.',
    intro: 'Guia do Exilado is a companion tool for Path of Exile 2. Here, you will learn how to use everything it offers.',
    blocks: [
      { t: 'h', text: 'Connect to the game' },
      {
        t: 'p',
        text: 'The app follows the game through the **log file** (Client.txt), which PoE2 writes on its own. It finds this file automatically in Steam, GGG and Epic installs.',
      },
      {
        t: 'steps',
        items: [
          'Open Guia do Exilado, then the game.',
          'Log in with a character. The app footer shows **Following your game**, with the character name, class and level.',
          'If the footer says the log was not found, pick the Client.txt file in **Settings → Integrations**.',
        ],
      },
      { t: 'demo', demo: 'status', caption: 'Footer with the game connected: character, level and campaign timer.' },
      { t: 'h', text: 'Display mode' },
      {
        t: 'p',
        text: 'The panels on top of the game only show with PoE2 in **windowed** or **borderless fullscreen** mode. In exclusive fullscreen, Windows does not let any window stay on top.',
      },
      { t: 'h', text: 'App language and game language' },
      {
        t: 'list',
        items: [
          '**App language**: Portuguese or English. Applies to menus, buttons and explanations.',
          '**Game language**: English (default) or Portuguese. Applies to everything from the game: items, currency, gems, modifiers, areas and bosses.',
        ],
      },
      { t: 'tip', text: 'Pick the same language as your PoE2 client. Regex searches and item reading depend on it.' },
      { t: 'goto', label: 'Open Settings → General & interface', route: '/configuracoes?s=interface' },
      { t: 'h', text: 'Open the app during a run' },
      {
        t: 'p',
        text: 'With the game in focus, **hold** [[hk:guideHold]]. The Guide shows up on top of the game without pausing it. A quick tap on the key still works normally in the game. If you prefer a key you just press, pick one in **Open the Guide**, under **Start here → Hotkeys**. Clicking back on the game hides the Guide.',
      },
      { t: 'h', text: 'Closing and updating' },
      {
        t: 'list',
        items: [
          'The window **X** only hides the app. To quit, use **Quit** on the tray icon, next to the Windows clock.',
          'When a new version is out, the footer shows a notice with an **Update now** button. The same button is in **Settings → Version**.',
          'Settings, saved searches, builds and notes stay after updating.',
        ],
      },
    ],
  },
  {
    id: 'campanha',
    icon: 'map',
    title: 'Campaign',
    short: 'The acts step by step.',
    intro: 'The Campaign tab follows the run through the acts. The guide moves forward on its own by reading the game log: nothing needs to be checked off.',
    blocks: [
      { t: 'h', text: 'Progress' },
      {
        t: 'list',
        items: [
          '**On the left**, the act route, area by area. The arrows next to the name switch acts and the **i** shows the icon legend (boss, reward, town, waypoint).',
          '**On the right**, the **current objective**, the permanent bonus available there and the next destination.',
          '**At the bottom**, the progress bar for each act and the timer.',
          '**Back** and **Next step** adjust the guide by hand when needed.',
        ],
      },
      { t: 'h', text: 'How the guide moves forward' },
      {
        t: 'list',
        items: [
          'Entering the step destination moves the guide to the next step.',
          'Skipping steps is fine: entering an area further ahead catches the guide up.',
          'Dying or going back to a checkpoint does not count as progress.',
          'Optional content (extra bosses, chests) shows with the step, without changing the route.',
        ],
      },
      { t: 'h', text: 'Area layouts' },
      {
        t: 'p',
        text: 'In the current objective, **View area layouts** shows the possible maps of the area. Click the one that matches your minimap: the Guide remembers the choice. In the game, the same panel opens on top of the screen with [[hk:zoneLayouts]].',
      },
      { t: 'h', text: 'Rewards' },
      {
        t: 'p',
        text: 'A list of every permanent campaign bonus (passive points, Spirit, resistances, life and more), in act order. The **Should have by now** and **Still to get** filters show what was left behind and what comes next. The list follows the current step on its own.',
      },
      { t: 'h', text: 'Performance and timer' },
      {
        t: 'p',
        text: 'The **Performance** view shows the time of each act, the record, the difference and the deaths of the run. **Export** saves it all to a spreadsheet, copies a summary ready to paste on Discord or saves a data file. The timer pauses on its own when the game loses focus, when the character stands still and on the login screen. The rules are in **Settings → Campaign**.',
      },
      { t: 'h', text: 'HUD' },
      {
        t: 'p',
        text: 'The current step also shows on top of the game, in a small panel called the **HUD**. Clicks go through the panel: only the buttons take the mouse. Drag it by the picture of the act and close it with the X.',
      },
      { t: 'demo', demo: 'hud', caption: 'HUD in Act 2: area boss, permanent bonus, next destination, times and level (red when below the area level).' },
      { t: 'goto', label: 'Open the Campaign', route: '/campanha' },
    ],
  },
  {
    id: 'regex',
    icon: 'search',
    title: 'Regex',
    short: 'Build, copy, paste in the game.',
    intro: 'The Regex tool makes it easy to search for gear and modifiers inside the game. It is especially useful during the campaign, when you need to find better weapons, gear with resistances or boots with movement speed at vendors.',
    blocks: [
      {
        t: 'p',
        text: 'You do not need to understand Regex to use the tool. Just pick what you are looking for and Guia do Exilado builds the search for you.',
      },
      {
        t: 'p',
        text: 'To use a search, copy the generated Regex, open the vendor or the stash in the game and press [[k:Ctrl+F]] followed by [[k:Ctrl+V]]. The character counter helps you stay within the game limit of 250 characters.',
      },
      { t: 'h', text: 'Vendor' },
      { t: 'p', text: 'The categories sit at the top (Vendor, Maps, Tablets, Relics and Item bases), with two screens beside them:' },
      {
        t: 'list',
        items: [
          '**Create search**: pick what you want to find. The **Your search** panel shows what you marked, the ready Regex and the buttons to copy and save.',
          '**My searches**: all your searches, split by category. Click one to copy it. The magnifier shows what it looks for, the star adds it to the quick menu ([[hk:regexMenu]]), and the three dots have **Edit**, **Rename** and **Delete**. Below are the vendor **Ready-made searches** for the campaign.',
        ],
      },
      { t: 'h', text: 'Tablets, Relics and Item bases' },
      {
        t: 'p',
        text: 'Pick the type, the rarity and the modifiers. One click marks **Want**, the second marks **Don\'t want** and the third clears it. In **Must have** you choose whether the item needs all, at least some or any of the modifiers.',
      },
      {
        t: 'p',
        text: 'The same search works for the stash and for trade: **Copy** takes it to the game and **Trade** opens the site with the same choices.',
      },
      { t: 'h', text: 'Quick menu' },
      {
        t: 'p',
        text: 'To make things easier during the campaign, Guia do Exilado has a quick menu that gives you your favorite searches without leaving the game.',
      },
      {
        t: 'p',
        text: 'With the vendor or the stash open, press [[hk:regexMenu]]. The menu shows up next to the mouse cursor, and you can pick a search with the mouse, with the arrow keys and Enter or with the numbers 1 to 9.',
      },
      { t: 'p', text: 'When you pick a search, the app fills in the game search box for you.' },
      { t: 'demo', demo: 'f6', caption: 'Favorite searches for a Crossbow campaign.' },
      {
        t: 'tip',
        text: '**Tip:** you can change how the quick menu works in **Settings → Regex and maps**, including which searches show up, closing the menu automatically and remembering your last choice.',
      },
      { t: 'goto', label: 'Open Regex', route: '/regex' },
    ],
  },
  {
    id: 'mapas',
    icon: 'target',
    title: 'Maps',
    short: 'Which maps are worth it.',
    intro: 'The Maps tool helps you decide which Waystones are worth running and which ones are better to skip, based on your build. It is inside the Regex tab.',
    blocks: [
      {
        t: 'p',
        text: 'You mark once the modifiers that hurt your build and the ones you are looking for, and Guia do Exilado uses those choices to build your stash and trade searches.',
      },
      { t: 'h', text: 'Search' },
      {
        t: 'p',
        text: 'The screen opens with your search ready. Click **Copy** and paste it in the stash with Ctrl+F and Ctrl+V, or **Trade** to look for Waystones on the site with the same search. League, tier and price are only for Trade.',
      },
      { t: 'p', text: 'Click **Change modifiers** to choose what goes in the search:' },
      {
        t: 'list',
        items: [
          '**Want**: click once on the modifier you are looking for. On properties, such as rarity or monster pack size, you can also set a minimum value.',
          "**Don't want**: click twice on the modifier that hurts your build.",
          '**Clear**: click once more.',
        ],
      },
      { t: 'p', text: 'What you mark is kept in profiles. The three dots let you create others, for example one for each build or for each farming strategy.' },
      { t: 'h', text: 'Map history and Sessions' },
      {
        t: 'p',
        text: 'Both screens are in the side menu, under **General**. Guia do Exilado keeps track of every map you run. In **Map history**, you see the average time, the best time and how many maps had a death. Click a map to see only that one, with its boss and every run you did. In **Sessions**, you see how each time you played went: how many maps you ran, how many per hour and where the time went.',
      },
      { t: 'h', text: 'Waystone panel' },
      {
        t: 'p',
        text: 'In the game, hover over a Waystone and press [[hk:omnikey]]. A panel shows the map numbers and a rating (Good, Low, Medium or High risk), with the dangerous and wanted modifiers at the top.',
      },
      { t: 'goto', label: 'Open Regex → Maps', route: '/regex?type=maps' },
    ],
  },
  {
    id: 'filtro',
    icon: 'layers',
    title: 'Loot filter',
    short: 'Hide what you do not want.',
    intro: 'The Filter tool lets you adjust the loot filter you already use, such as NeverSink or one made on FilterBlade. You can hide what does not matter and give more highlight to what matters for your build.',
    blocks: [
      {
        t: 'p',
        text: 'The big advantage is that your changes are never lost: when the original filter gets an update, you apply the new version with one click and everything you changed is still there.',
      },
      { t: 'h', text: 'How to use it' },
      {
        t: 'steps',
        items: [
          'Follow a filter on the website and select it in the game options. As soon as the game downloads the filter, it shows up in the tool.',
          'Browse the categories in the side menu. To hide a whole tier, just uncheck the box next to it.',
          'To change how an item is highlighted, open the tier and drag the item to another tier. You can also use the right mouse button.',
          'Click **Apply in game**. In the game, the filter shows up with the name **GuiaDoExilado**.',
        ],
      },
      { t: 'demo', demo: 'filter', caption: 'Changes to the "Zahduk campanha Crossbow" filter, with two currencies moved to another tier.' },
      { t: 'h', text: 'Undo changes' },
      {
        t: 'p',
        text: 'All your changes are gathered in **Your changes**. You can undo them one by one or go back to the original filter whenever you want.',
      },
      { t: 'h', text: 'When the filter updates' },
      {
        t: 'list',
        items: [
          'A dot shows up on the Filter tab to let you know there is a new version. Click **Apply in game** to use it with your changes.',
          'If you want to check right away, **Get update** looks for the latest version of the filter.',
          'If a change no longer makes sense in the new version, it is marked in **Your changes** so you can review it.',
        ],
      },
      { t: 'h', text: "Zahduk's Filters" },
      {
        t: 'p',
        text: 'My item filters, ready to follow. Click **Follow on the site**, then **Follow**, and pick the filter in the game.',
      },
      { t: 'tip', text: '**Tip:** the original filter on the website stays the same. Your changes are kept only in Guia do Exilado.' },
      { t: 'goto', label: 'Open the Filter', route: '/filtro' },
    ],
  },
  {
    id: 'upgrader',
    icon: 'swords',
    title: 'Upgrader',
    short: 'Is the item better than yours?',
    intro: 'The Upgrader shows whether an item is better for your build before you buy or equip it. It is great for not spending currency on something that would end up making your character weaker.',
    blocks: [
      {
        t: 'p',
        text: 'To work, it uses Path of Building 2 installed on your computer. Paste your character code once and update it when it changes.',
      },
      { t: 'h', text: 'How to use it' },
      {
        t: 'steps',
        items: [
          'Install Path of Building 2. Guia do Exilado finds it on its own; if it does not, point to the folder in **Settings → Integrations**.',
          'In Path of Building 2, import your character and select your main damage skill. Then paste the code in the **Upgrader** (a pobb.in link or the file also works).',
          'In the game, hover over an item and press [[hk:pobCompare]]. A card shows a score and what gets better or worse.',
        ],
      },
      { t: 'demo', demo: 'upgrader', caption: 'Card for a bow with the "Pathfinder ice shot" build.' },
      { t: 'p', text: 'Inside the app, the tool has three tabs:' },
      {
        t: 'list',
        items: [
          '**Gear**: shows your character stats and what it is wearing. Click the item you want to improve.',
          '**Compare item**: shows the full comparison, line by line, between the new item and the one you are using.',
          '**Find upgrades**: looks on the trade site for items that improve your character and shows the score of each one.',
        ],
      },
      { t: 'h', text: 'Reading the score' },
      {
        t: 'p',
        text: 'A score of **50** means the item is the same as the one you are already using. Above 50 it is better; below, it is worse. If the item drops a resistance below the cap or you lack mana, level or attributes to use it, the card warns you, even with a high score.',
      },
      { t: 'h', text: 'My character' },
      {
        t: 'p',
        text: 'The Upgrader always compares with **your character**. Import it in Path of Building 2, copy the code and paste it in the **Upgrader** or in **My character**: it is the same in both. Paste it again when you level up or change an item.',
      },
      { t: 'tip', text: '**Tip:** the **My character** screen also shows what is missing to reach the current stage of the build you follow. In the Upgrader top bar you choose whether to rate the item for **Map** or **Boss**.' },
      { t: 'goto', label: 'Open the Upgrader', route: '/upgrader' },
      { t: 'goto', label: 'Open My character', route: '/meu-personagem' },
    ],
  },
  {
    id: 'preco',
    icon: 'diamond',
    title: 'Price check',
    short: 'What the item is worth.',
    intro: 'The price check shows how much an item is worth without you having to leave the game. It looks up the official trade site and brings the listings closest to your item.',
    blocks: [
      {
        t: 'p',
        text: 'Hover over the item and press one of the keys below. The price window opens next to your inventory or stash, without covering the item, and you keep playing normally.',
      },
      {
        t: 'keys',
        rows: [
          { hk: 'priceCheck', text: 'Opens the price window, which closes on its own when you move the mouse away. Hold Ctrl to keep it open.' },
          { hk: 'priceLocked', text: 'Opens the price window and it stays on screen until you press Esc or click outside.' },
        ],
      },
      { t: 'h', text: 'What the window shows' },
      {
        t: 'list',
        items: [
          '**Estimated value**: a price range based on the cheapest similar listings, with how much you can trust it.',
          '**Listings**: price, item level, seller and how long the item has been listed. The eye icon shows the listed item.',
          '**Whisper**: sends the ready-made message to the seller with one click.',
          '**Currency**: current poe.ninja price, value of the whole stack and price per unit.',
        ],
      },
      { t: 'h', text: 'Adjusting the search' },
      {
        t: 'p',
        text: 'Each modifier can be checked or unchecked, with a minimum and maximum value. Use **Exact** to look for items with the same values as yours or **Broad** to see slightly weaker items. You can also switch the league at the top of the window.',
      },
      { t: 'h', text: 'Trade account' },
      {
        t: 'p',
        text: 'Connecting your trade account is optional, but it makes the searches and the Upgrader more complete. To do it, go to **Settings → Price check → Sign in** and log in on the official page. Guia do Exilado never sees your password.',
      },
      {
        t: 'tip',
        kind: 'warn',
        text: '**Tip:** if you see "Wait" with a few seconds, that is the trade site search limit. Wait for the time shown and try again.',
      },
    ],
  },
  {
    id: 'paineis',
    icon: 'window',
    title: 'In-game panels',
    short: 'Info on top of the game.',
    intro: 'The panels show up on top of the game when you press a key. They give you information right away, without opening websites or leaving your run.',
    blocks: [
      { t: 'h', text: 'Item information' },
      {
        t: 'p',
        text: 'Hover over an item and press [[hk:omnikey]]. The panel you get depends on the item:',
      },
      {
        t: 'list',
        items: [
          '**Gear and other items**: shortcuts to the Wiki, PoE2DB and Craft of Exile. With a build in the Upgrader, there is also a button to look for an upgrade.',
          '**Waystones**: the map rating, explained in the Maps section.',
          '**Gems**: the gem groups of your build, at the stage of your level. Use [[hk:gemSetPrev]] and [[hk:gemSetNext]] to switch groups and click a gem to search for it in the game.',
        ],
      },
      { t: 'h', text: 'Other panels' },
      {
        t: 'keys',
        rows: [
          { hk: 'zoneLayouts', text: 'Shows the layouts of the current area. Pick the one that matches your minimap.' },
          { hk: 'passiveTree', text: 'Shows your build tree on top of the game tree. Green is a new point, white stays and red goes away.' },
          { hk: 'stashPrices', text: 'Hold it with a special stash tab open, such as Currency or Essences, to see the price of each item.' },
          { hk: 'runeshape', text: 'Shows the possible rune rewards, with the price of each one.' },
        ],
      },
      { t: 'h', text: 'Move, pin and close' },
      {
        t: 'list',
        items: [
          'You can drag the cards and the tree wherever you like and pin them with the pin button.',
          'Opening a new panel closes the previous one, unless it is pinned.',
          'A tap on [[k:ESC]] closes the open panel.',
        ],
      },
      {
        t: 'tip',
        text: '**Tip:** in **Settings → General & interface** you can turn each panel on or off and change its size, position and look.',
      },
    ],
  },
  {
    id: 'economia',
    icon: 'coins',
    title: 'Economy',
    short: 'League prices.',
    intro: 'The Economy tab shows poe.ninja prices inside the app, split by category. It is useful to know what is worth selling and to follow the league market.',
    blocks: [
      {
        t: 'list',
        items: [
          '**Categories**: the left menu has Currency, Fragments, Runes, Essences, Gems, Delirium and more. The star saves an item to your **Favorites**.',
          '**Highlights**: the top shows the items in the spotlight right now, along with the league choice.',
          '**Change**: each item shows its current value, a small chart and how much the price changed in the last 7 days.',
          '**Rates**: what each currency is worth now and how much was traded per hour.',
          '**League start**: what went up and down the most in the first week of the last leagues.',
          '**Flip**: what you can buy and sell for a gain in the in-game exchange.',
          '**By name**: search a unique, gem, currency or base and see its average price.',
          '**Gamble**: bases worth an Orb of Chance.',
          '**Converter**: converts values between currencies, for example how many Exalted Orbs a Divine Orb is worth.',
        ],
      },
      { t: 'tip', text: '**Tip:** the search looks through every category at once.' },
      { t: 'goto', label: 'Open the Economy', route: '/economia' },
    ],
  },
  {
    id: 'guias',
    icon: 'book',
    title: 'Guides and Builds',
    short: 'Guides, builds and your build.',
    intro: 'In the Guides tab you find short texts to read inside the app, in the Builds tab, a library of builds from content creators, and in the Guide build tab, the build you follow.',
    blocks: [
      { t: 'h', text: 'Guides' },
      {
        t: 'p',
        text: 'Guides are split by topic (Campaign, Endgame, Farm, Crafting and Economy) and by level (beginner, intermediate and advanced). You can keep the ones you want in **Favorites** or **Read later**, and the **History** shows what you have already read.',
      },
      { t: 'h', text: 'Builds' },
      {
        t: 'p',
        text: 'Pick the class, whether the build is for league start or endgame and the guide language. In **View build** you find the summary, the playstyle, the difficulty and the creator links, such as the written guide, video and Path of Building.',
      },
      { t: 'h', text: 'Follow a build' },
      {
        t: 'p',
        text: 'Click **Follow** on a library build, or paste a Path of Building code or a link (pobb.in, poe.ninja, Maxroll, Mobalytics) in the **Guide build** tab. The app splits the build into the stages the creator set and shows the gems, items, tree and notes of each one. In game, [[hk:followBuild]] shows the stage of your level. A build from a poe.ninja character has an **Update** button: when the build changes there, one click brings the new version.',
      },
      {
        t: 'tip',
        text: '**Guide build and My character:** the build you follow shows in the gems and the tree ([[hk:passiveTree]]). The Upgrader uses only **your character**.',
      },
      { t: 'goto', label: 'Open the Guides', route: '/guias' },
      { t: 'goto', label: 'Open Guide build', route: '/minha-build' },
    ],
  },
  {
    id: 'castelos',
    icon: 'shield',
    title: 'Castles',
    short: "The league's faction war.",
    intro: 'In the Conquerors of Wraeclast league, the Ezomyte, Maraketh and Karui factions fight over the castles of the atlas. The **Castles** button shows up in the side menu while the war is on.',
    blocks: [
      {
        t: 'list',
        items: [
          '**Scoreboard**: how many castles each faction holds, its share of the atlas and how much it changed today.',
          '**Ranking and conquests**: the players with the most castles and the castles that changed hands since you opened the app.',
          '**War map**: every castle with its faction emblem. The dashed gold line marks the border between factions.',
        ],
      },
      {
        t: 'p',
        text: 'Type your account (**Name#1234**) to see your castles highlighted: gold glow and a crown on yours, red glow and a danger triangle on the ones under attack.',
      },
      {
        t: 'tip',
        text: '**Tip:** in **Settings → General & interface → Castles** you turn on the card over the game and the Windows notifications when one of your castles is attacked or lost.',
      },
      { t: 'goto', label: 'Open Castles', route: '/castelos' },
    ],
  },
  {
    id: 'templo',
    icon: 'diamond',
    title: 'Vaal Temple (beta)',
    short: "Plan Atziri's temple before spending your cards.",
    intro: "Build Atziri's temple here at your own pace, outside the game. It helps most when you don't know where to place a room, or when you want to plan the whole temple before you start. You don't need to memorise the rules: the app shows where each room fits and, when it doesn't fit, tells you why.",
    blocks: [
      {
        t: 'list',
        items: [
          '**Build**: pick a room and click one of the lit tiles. You can save your layouts and copy a code so a friend can open the same temple in their app.',
          '**My temple**: for when you are playing. Make the temple match yours, mark the cards and medallions you were given and click **Show where to place**. The app shows the order and the spot for each card.',
          '**Ready layouts**: three finished temples, one to reach Atziri, one to farm the full temple and one with lots of Smithies. They all open step by step.',
          '**Rooms and rules**: what each room gives at each tier and which rooms it works with.',
        ],
      },
      {
        t: 'p',
        text: '**Example:** you were given a Path, a Garrison and a Smithy. Mark all three in My temple, click **Show where to place** and place them in the game in the order shown.',
      },
      {
        t: 'tip',
        text: '**Tip:** some rooms go away after the run. Click them in the app before the next round, and your temple stays the same as the one in the game.',
      },
      { t: 'goto', label: 'Open Vaal Temple', route: '/templo' },
    ],
  },
  {
    id: 'ferramentas',
    icon: 'sliders',
    title: 'Tools',
    short: 'Small everyday tools.',
    intro: 'Smaller features that help with everyday play. They live in the side menu: Economy in **Featured**; Craft and Instill in **Items**; Live search, Macros, Alarms, Notes and Class wheel in **Tools**.',
    blocks: [
      { t: 'h', text: 'Macros' },
      {
        t: 'p',
        text: 'Macros send chat commands without you having to type. Press [[hk:hideout]] to go straight to your hideout or [[hk:macroMenu]] to open a menu with your commands, such as /exit, /dnd and /played. Pick one with the mouse or with the numbers 1 to 9.',
      },
      { t: 'demo', demo: 'macros', caption: 'Macro menu with the saved chat commands.' },
      { t: 'h', text: 'Craft simulator' },
      {
        t: 'p',
        text: 'Try currency, essences and omens on a base without spending anything in the game. The **Modifier pool** shows what can roll and the chance of each modifier.',
      },
      { t: 'h', text: 'Instill' },
      {
        t: 'p',
        text: 'Look up a passive by name or effect and see the three emotions it needs. The order matters: follow the numbers 1, 2 and 3. **Find in game** finds the passive for you.',
      },
      { t: 'h', text: 'Alarms and Notes' },
      {
        t: 'list',
        items: [
          '**Alarms**: create a timer or pick a time. The alert plays a sound and shows up on top of the game.',
          '**Notes**: a notebook with templates and a goal list. You can pin a note on top of the game.',
        ],
      },
      { t: 'goto', label: 'Open Macros', route: '/ferramentas' },
    ],
  },
  {
    id: 'configuracoes',
    icon: 'gear',
    title: 'Settings',
    short: 'Where each option is.',
    intro: 'Settings are under the gear button at the top of the window. If you do not know where an option is, use the search at the top of the menu.',
    blocks: [
      {
        t: 'list',
        items: [
          '**General & interface**: languages, window size, opening with ESC and the options for each in-game panel.',
          '**Integrations**: character, game and Path of Building 2.',
          '**Campaign**: how the guide and the timer work.',
          '**Regex and maps**: quick menu options and the active map profile.',
          '**Price check**: price check options and your trade account.',
          '**Streaming (OBS)**: a link to show the Guide on your stream.',
          '**Version**: installed version and update button.',
        ],
      },
      {
        t: 'tip',
        text: '**Tip:** **Interface scale** changes the size of the main window, and **General overlay size** changes every in-game panel at once.',
      },
      { t: 'goto', label: 'Open Settings', route: '/configuracoes' },
    ],
  },
];
