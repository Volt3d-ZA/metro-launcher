# Metro

A Windows-only desktop game launcher for games already installed on your computer.

## Download

The main distribution channel is [GitHub Releases](https://github.com/Volt3d-ZA/metro-launcher/releases/latest). Download the latest `Metro-Setup-<version>.exe` and run it.

Installed copies of Metro update themselves: Metro checks GitHub for a newer release shortly after launch and every few hours, downloads it in the background, and asks you to restart when it is ready. You can also check manually from **Settings → SYSTEM → UPDATES** or the tray menu.

## Features (v1)

- MetroX: a fullscreen big-picture mode with keyboard and controller navigation
- Automatic cover art.
- Automatic game version detection in the details panel
- Automatic updates from GitHub Releases, with in-app progress and restart prompt
- Track last played date and total play time automatically
- Automatic local save data backups to external drives
- Game achievements
- Multiple local profiles

## MetroX

The **METROX** button in the top center of the launcher opens MetroX, a fullscreen big-picture view built for couch play.

Launching into MetroX plays a quick fullscreen boot intro: the window switches to fullscreen first, then an accent bloom opens from the **METROX** button (or the screen center on a startup launch), a MetroX badge assembles inside pulsing and orbiting rings while the **METROX** wordmark appears, and the intro zooms away to reveal the MetroX home screen. With MetroX **Motion** set to **CALM**, MetroX switches to fullscreen immediately without the intro.

- The screen shows full-bleed key art, the game description, version, play time, and achievement progress for the selected game. On the **PC GAMES**, **ReComps**, **FAVORITES**, and **HOME** game tiles, MetroX uses each game's **widescreen 16:9 key art** when available, filling the 16:9 tile edge to edge. The same 16:9 variant is each game's **default Game Background** in MetroX, and can also be chosen explicitly from **SNEAK PEEKS**; it scales and crops to match the monitor's aspect ratio (the whole art on 16:9, top/bottom cropped on ultrawide, sides cropped on 16:10 or 4:3). Selecting a sneak-peek screenshot overrides that default for that game only. Games without widescreen art use their original portrait cover as the default background and fall back to the fitted cover inside the 16:9 tile over a blurred fill of the same art, or the first screenshot.
- MetroX opens on **HOME** by default: the Metro Home dashboard with recently played and longest played games, trophies unlocked this week and this month, and recent trophy activity. The top bar runs **HOME**, **FAVORITES**, **PC GAMES**, **ReComps**, and **WISHLIST**, with **FAVORITES** directly to the right of **HOME** and **WISHLIST** always last. Games are grouped into **PC Games** (the default), **ReComps**, or **Apps** using the **CATEGORY** selector in the **ADD A GAME** / **EDIT GAME** dialog; the **PC GAMES** and **ReComps** tabs show their matching category; the **APPS** tab is temporarily hidden, and choosing a HOME card jumps to that game under its category tab. On **HOME**, the d-pad / left stick moves the focus between the **RECENTLY PLAYED** and **LONGEST PLAYED** buttons (or the empty-state buttons), and **A / Cross** activates the focused button. The fullscreen HOME background always shows the recently played game, using that game's selected background or its default cover art.
- **← →** browse the shelf, **↑ ↓** switch between HOME, FAVORITES, PC GAMES, ReComps, and WISHLIST on the keyboard (with a controller connected, use **LB / RB** or **L1 / R1**), **Enter** plays or stops the selected game, **F** toggles a favorite, and **Esc** opens the Menu sidebar (choose **EXIT METROX** to leave MetroX; **Esc** again closes the sidebar). Switching navigation tabs plays a quick side fade: the new tab's content fades in from the right when moving to a later tab and from the left when moving back (with the shelf trailing by a hair), and CALM motion switches instantly.
- The **hamburger button** to the left of the **METROX** wordmark in the top-left corner opens the side menu (**SETTINGS** and **EXIT METROX**; clicking outside, **Esc**, or the controller Menu / Start button closes it again). Choosing **SETTINGS** opens the **MetroX control deck** inside MetroX without leaving fullscreen. Unlike the launcher's settings page, it is built around customizing the console experience, with a live preview that updates as you change options: **APPEARANCE** (MetroX theme, accent color, backdrop style, art brightness, motion, title size), **HUD & SHELF** (clock, clock size, profile badge, game details, description, genre tags, shelf visibility, shelf card size, hint button size), **AUDIO** (interface sounds on/off, volume, test cue, controller vibration on/off; navigation rumble is fixed at 3%), and **SYSTEM** (launcher theme, run on startup, launch into MetroX, start minimized, updates, reset MetroX customization). Clock size and hint button size are separate options, each offering **SMALL**, **STANDARD**, and **LARGE**; resetting MetroX customization restores both to **STANDARD** along with the other MetroX options. Use **↑ ↓** to pick a row, **← →** to change a value, **Enter** to select, **Tab** to switch sections, and **Esc** to go back. With a controller, use the d-pad or left stick, **A / Cross**, **LB / RB** for sections, and **B / Circle** to go back. MetroX customization is stored locally and does not touch profiles, libraries, or achievements.
- MetroX has its own themes that only appear inside MetroX. Its standard dark console look is **JOYSTATION**, currently the only theme offered; the **METRO** Xbox 360 dashboard theme (lowercase text nav, green hub tiles, spotlight and peeking tiles, and dashboard motion) is hidden while it is being refined and will return at a later stage. These themes never appear in the launcher's Settings, and changing the launcher theme does not change the MetroX theme.
- Xbox, PlayStation 5 DualSense (including DualSense Edge), and DualShock 4 controllers work too: d-pad or left stick moves between the home buttons on **HOME** and browses the shelf on the library tabs, while **LB / RB** (L1 / R1) switch between **HOME**, **FAVORITES**, **PC GAMES**, **ReComps**, and **WISHLIST** in that order, and those bumper glyphs flank the top navigation bar just outside its border while a controller is connected. On **HOME**, the d-pad or left stick moves focus between the home buttons and **A / Cross** activates the focused button. On **PC GAMES**, **ReComps**, and **FAVORITES**, d-pad or left stick down opens the hovered or selected game's details. **A / Cross** plays or stops, **X / Square** toggles a favorite (and on the **SNEAK PEEKS** rail in details sets the focused screenshot or the 16:9 widescreen art card as that game's background), **Y / Triangle** toggles **Metro Input** for the focused game (or the game whose details are open), **View / Share** opens the control deck, **Menu / Start / Options** opens a left-hand sidebar containing **SETTINGS** and **EXIT METROX** (navigate with d-pad / left stick, **A / Cross** selects, **B / Circle** or Menu closes; **EXIT METROX** leaves MetroX and returns to the launcher), and **B / Circle** backs out of details, the sidebar, or Settings without leaving MetroX; MetroX is exited only through **MENU ? EXIT METROX**. On **WISHLIST**, d-pad / left stick moves between cards, **A / Cross** opens the best available store price, and **X / Square** refreshes prices. When a controller is connected, MetroX hides keyboard/mouse button hints in favour of controller hints. Controller hints on UI buttons use the console artwork for each pad: Xbox hints show the white Xbox Series **A / B / X / Y** buttons plus **LB / RB** and d-pad glyphs, and PlayStation hints show the white PS5 **✕ / ○ / □ / △** icons with **L1 / R1** and d-pad glyphs. Their size follows the **HINT BUTTON SIZE** option in the control deck.
- MetroX reads controller input from Chromium's Gamepad API when it reports a pad and falls back to the same native SDL watcher otherwise. After a Metro Input / HidHide game session ends, the controller therefore keeps working in MetroX without unplugging and reconnecting it. The watcher runs whenever MetroX is open.
- The launcher's **Settings → CONTROLLERS**, **STORAGE**, **SAVE BACKUP**, and **ACHIEVEMENTS** pages remain available for launcher-level diagnostics and maintenance. A connected controller is also logged to `%APPDATA%\metro-launcher\gamepad.log`.
- **Metro Input** (at the bottom of **Settings → CONTROLLERS**) is a Steam Input-style controller layer for games launched from Metro. It keeps per-game profiles plus a default profile, with **GAMEPAD** (virtual Xbox 360 controller remapping/passthrough), **KEYBOARD & MOUSE** (left stick WASD, right stick mouse, triggers right/left click), and **HYBRID** (gamepad with mouse aiming) templates. Buttons, sticks, and triggers can be remapped to virtual Xbox 360 inputs, keyboard keys, or mouse movement/buttons, with deadzones and mouse sensitivity. When a game has no native controller support (Steam reports neither Full nor Partial Controller Support), Metro Input is skipped automatically so no virtual controller or translated controller input is pushed to it; an explicit per-game profile choice overrides this. Games with **native PlayStation controller support** (Steam reports DualShock or DualSense Controller Support) are also skipped by default: the physical DualShock / DualSense controller passes straight through to the game so it keeps its native PlayStation button icons instead of seeing a virtual Xbox 360 pad; an explicit per-game profile choice overrides that as well. Every game's hero view in **Metro** and **MetroX** (plus the Metro right-click game menu and MetroX's **GAME DETAILS** panel) has a **gamepad icon toggle button** (accent/glowing when on, muted when off; hover tooltip explains the action and current state): turning it off stores a per-game Off override, while turning it on restores the default profile when allowed or explicitly assigns the default profile to auto-skipped games. The icon button updates immediately and stays in sync with **Settings → CONTROLLERS**. Mapping runs only while a game launched from Metro is running; the native `MetroInput` helper reads controllers through SDL3 independently of window focus, feeds a virtual Xbox 360 pad through **ViGEmBus**, sends keyboard/mouse input, and uses **HidHide** to hide the physical HID controller (PlayStation / Switch / generic HID pads) from the game so it sees only the virtual pad. Before starting the game, Metro waits for the virtual Xbox 360 pad to receive an XInput slot (normally slot 0), so games that only look for XInput controllers during startup — such as FromSoftware's Elden Ring, Sekiro and Dark Souls titles — detect it immediately; if another XInput device already holds slot 0, the Metro Input log reports the actual slot and the conflict. Both drivers are bundled as official installers and Metro setup installs them automatically (silently, with no HidHide desktop shortcut left behind); if they are still missing, the Metro Input panel can retry installation with Windows administrator approval, and any controller that was connected during driver setup should be reconnected (or Windows restarted) so HidHide can filter it. Xbox XInput controllers are not hidden by HidHide and may remain visible to the game as an extra controller slot. Profiles are stored locally in `%APPDATA%\metro-launcher\input-config.json` and never modify installed games. For **ReComp sessions** whose executable is a launcher (for example `Bloodborne.Launcher.exe`, `ReCompLauncher.exe` or another `*Launcher*.exe`), Metro Input starts in a built-in **Launcher (Mouse & Keys)** mapping so the launcher's settings/Play window can be used from the controller right away: both sticks move the mouse, **A** or **RT** clicks, **B** or **Back** is Esc, **X** or **Start** is Enter, the d-pad sends arrow keys, **Y** is Tab, and **LB / RB** scroll the wheel. Metro Input switches back to the game's own controller profile automatically once the launcher starts a game process; click **L3 + R3** (both sticks) at any time to toggle the mapping manually. A toast confirms each mode change.
- Double-click a shelf tile to launch it. On **PC GAMES**, **ReComps**, and **FAVORITES**, pressing d-pad down / left stick down on a controller opens the selected game's details without launching it; with the mouse resting on a game tile, d-pad down / left stick down opens that card's details instead. On **HOME**, the d-pad / left stick moves between the home buttons; scrolling down with the mouse wheel while resting on a **HOME** dashboard card opens that card's details. Like the PS4 dynamic menu in the reference clip, the game's backdrop art stays fixed while the shelf exits upward and the details cells shift up from below with a long deceleration: the first screen holds translucent stat cards (unlocked / total trophies and percent; version, genres, play time, last played) above a horizontal **ACHIEVEMENTS** rail of tall trophy cards (lock or tick state, bronze or gold trophy artwork, **AUTO** and hidden badges, name, description, unlock date), followed by **SNEAK PEEKS** screenshot cards (ending with a 16:9 widescreen-variant card built from the game's key art for use as the MetroX background; games without widescreen art fall back to a portrait original-cover card) and the desktop launcher's read-only **GAME DETAILS** (title, version, added, last played, play time, favorite, achievement count), **ABOUT** (genres and description) and **FILE LOCATION** (installed drive and executable path) panels. A non-active shelf tile also becomes the active game on the stage. D-pad down / left stick down glides the cells to the next stop (from the ACHIEVEMENTS rail down to SNEAK PEEKS and the GAME DETAILS grid); d-pad up / left stick up glides back and, at the very top, returns to the game shelf (wheel up at the top does too). The glide uses a long ease-in-out, retargets smoothly when the d-pad is tapped again mid-flight, and hands over to the mouse wheel when it is scrolled; CALM motion jumps straight to each stop. D-pad left / right or the left stick cycles the focused card in the **ACHIEVEMENTS** rail, and once scrolled down to it, the **SNEAK PEEKS** rail, wrapping around and keeping the focused card in view; keyboard **← / →** does the same. Every game's default MetroX background is its cover art: the 16:9 widescreen variant when available, otherwise the original portrait cover. While the **SNEAK PEEKS** rail is in view, its footer hint shows **X / Square** - pressing it selects the focused sneak peek or 16:9 widescreen variant card as that game's MetroX background (marked **BACKGROUND** and stored locally per game as `'wide'` for the cover-art choice; older stored `'cover'` choices migrate automatically). A selected screenshot overrides the default background for that game only. Selecting the 16:9 variant shows it full-bleed on the shelf and details backdrop with CSS `cover`, so the visible crop changes with the monitor's aspect ratio (16:9 shows the whole art, ultrawide crops the top and bottom, 16:10 / 4:3 crops the sides). Games without widescreen art default to and fall back to the original cover as a framed portrait over the blurred ambient art. Unlocked achievements appear first in the ACHIEVEMENTS rail (and in the desktop Achievements panel), with the remaining achievements in list order. The details scrollbar stays hidden while the page still scrolls with the wheel, d-pad, or stick. **B / Circle**, **Esc**, its **CLOSE** button, or clicking outside the cards closes the page. With MetroX **Motion** set to **CALM**, the page opens and closes without the slide.
- MetroX plays navigation sounds taken from the JoySystem reference video: a tonal tick when browsing or switching filters, a brighter accent for favorites, a rising cue when playing or opening a game, and a soft click when going back. When navigating with a controller, it also rumbles at a fixed **3%** strength. Vibration is independent of the interface sound volume and the mute toggle, persists across restarts, and works on Xbox controllers (standard gamepad rumble) and PlayStation controllers (PlayStation 5 DualSense, DualSense Edge, and DualShock 4 HID rumble reports over USB and Bluetooth); controller vibration can be turned on or off under **AUDIO** in the control deck; the vibration strength option is hidden.
- MetroX launches games like a console home screen: pressing **PLAY** (or double-clicking a game tile, or pressing **A / Cross** on **PC GAMES**, **ReComps**, or **FAVORITES**) fades the hub into a fullscreen splash made from the chosen game's title card with the dark **Please wait...** pill over it, and holds that fullscreen card until the game launches. The splash prefers the game's **widescreen 16:9 key art**, searched in order: Epic Games Store `OfferImageWide` (2560x1440), Steam's store background `page_bg_raw` (1438x810), GOG `coverHorizontal` (1600x740), then Steam's widescreen store capsule (616x353). If no widescreen art is available it uses the portrait cover over a blurred fill, or its first screenshot / title when it has no cover. MetroX keeps that fullscreen cover art on top of the incoming game for as long as the game needs to open its window, then fades directly from the cover into the now-focused game and minimizes the Metro window — so the desktop is never exposed between the cover art and the game. MetroX stays open in the background while the game runs; when the game closes, MetroX is restored fullscreen and focused as the first thing you see. No **LAUNCHED** / launch toast popup is shown for games launched from MetroX. If the launch fails, the splash is cancelled, MetroX stays open, and the error toast is shown.
- MetroX uses the same local library, profiles, achievements, and play-time tracking as the rest of Metro, and restores the window's previous fullscreen state when you leave.

## ReComps

ReComps are native PC recompilations and source ports of console and classic games, managed separately from PC offline games.

- **Live catalog source:** Metro pulls the catalog from [recomp.party](https://recomp.party), which rebuilds its public static JSON (`projects.json` plus the cover-art `search.json` index) from GitHub every six hours. It currently lists over 1,690 available projects covering over 1,280 games, with cover art and Wikidata-sourced developer, publisher and genre facts. The merged catalog is cached in `%APPDATA%\metro-launcher\recomp-catalog-cache.json` and reused for six hours; **REFRESH CATALOG** in the add window fetches the latest list immediately, and the cached catalog is shown if recomp.party cannot be reached.
- **Dedicated add flow:** use **+ ADD A RECOMP** in the desktop library sidebar or the **ADD A RECOMP** empty-state button on the **RECOMPS** library filter; MetroX's **ReComps** tab lists the ReComps you have added (it has no add button, and its empty state points back to the Metro library). The catalog window supports searching by game, project, developer, genre or platform, filtering by static recompilation / source port and original platform, sorting by popularity, recent update, newest or name, and viewing cover art, description, developers, publishers, genres, original release year, toolchain, GitHub stars and latest release. Choose the installed executable and add the project; its catalog metadata and cached cover art are saved to the library. Each project links out to its GitHub repository, recomp.party page and latest release.
- **Covers and offline use:** cover thumbnails in the catalog load from recomp.party; when a ReComp is added, its cover is downloaded into `%APPDATA%\metro-launcher\recomp-covers\` and embedded as a data URL so library tiles and details keep working offline. ReComp entries never trigger Steam cover/info lookups or Steam AppID linking.
- **Separate PC and ReComp systems:** the standard **+ ADD A GAME** form only creates **PC Games** and **Apps**; ReComps can only be added through the ReComp catalog. The desktop library sidebar has **ALL GAMES**, **PC GAMES**, **RECOMPS**, **FAVORITES** and **RECENTLY PLAYED** filters, and MetroX keeps **PC GAMES**, **ReComps**, and **WISHLIST** as separate tabs. Both the desktop library's **APPS** tab and MetroX's **APPS** tab are temporarily hidden; Apps entries already in a library stay visible under **ALL GAMES**.
- **16:9 key art:** ReComp entries also look up widescreen key art for the original game from its store listings — PlayStation Store (EDITION_KEY_ART / BACKGROUND, 1920x1080 or 4K), Microsoft Store (SuperHeroArt / TitledHeroArt), Steam, Epic or GOG — using the store ids in recomp.party's games data (or a close title match). The artwork URL is saved as `wideArtUrl` on the entry (new entries and edits look it up right away; existing entries are backfilled in the background), so MetroX tiles, backgrounds and the launch splash use 16:9 art instead of the portrait cover.
- **Editing and syncing:** ReComp entries open their own edit window (not the standard game editor), showing the linked recomp.party project and allowing cover art, executable and favorite changes. **REFRESH DETAILS** re-reads the live/cached catalog to update project info, genres, description, latest release and cover art.
- **Launcher hand-off:** many ReComp builds open their own launcher window before starting the game, and some launchers start the game from a different folder or hand off to a child process. Metro follows the whole process tree of the launched ReComp, so the session stays active while either the launcher or the game is running; MetroX (when launched from MetroX) stays minimized in the background and is restored fullscreen and focused only after both the launcher and game have closed, without an early “game closed” dialog.
- **Launcher controls with a controller:** ReComp launchers named like `*Launcher*.exe` (for example `Bloodborne.Launcher.exe` or `ReCompLauncher.exe`) open with the controller in the **Launcher (Mouse & Keys)** mapping described under **Metro Input** above, so the settings/Play window is usable with the d-pad, sticks, A and B without a keyboard. It returns to the game's controller profile automatically when the ReComp launcher starts the game as a child process; for single-process launchers (where the launcher turns into the game in the same window) or any other ReComp, click **L3 + R3** (both sticks) to toggle the mapping. The same tip is shown in the ReComp add/edit window and MetroX game details.
- **Metro achievements (built in):** Metro has its own local achievement sets for ReComp games — no account or third-party service is needed. Bundled sets live in `electron/achievements/` (`bloodborne.json` ships 40 Bloodborne achievements); extra or overriding sets can be dropped into `%APPDATA%\metro-launcher\achievements\` as JSON. Sets match a ReComp by game title and original platform (optionally project repo) and can define `event` names, rcheevos-style memory `trigger` rules, Xbox `native` ids and trophy-log ids. **SYNC ACHIEVEMENTS** (and adding a ReComp) refreshes the list; **EDIT RECOMP** shows what is linked, and icons can be toggled by hand on this PC. Unlocks in a ReComp launched from Metro pop up with the achievement toast and are stored in the library: Metro opens a local achievement pipe for every ReComp launch (`RL_SESSION` / `METRO_ACH_SESSION`), so builds using the Recomp Achievements SDK connect automatically (memory-rule, event and `native` unlocks; `native_list` names from the game's runtime also become Metro achievements even with no set), and marker files such as Lantern Engine's `trophies.log` are watched for new trophy unlocks. The Settings **ACHIEVEMENTS** page explains the local setup. **RetroAchievements** stays available as an optional source when configured (see below) and takes precedence for ReComps when enabled.
- **RetroAchievements:** open **Settings → ACHIEVEMENTS** and enter your retroachievements.org username and Web API key to import real achievement lists and your progress for ReComps from RetroAchievements instead. Metro matches a ReComp to a RetroAchievements game set by original platform and title (cached game lists are kept under `%APPDATA%\metro-launcher\achievement-cache\retroachievements`), and **SYNC ACHIEVEMENTS** (or a game exit) pulls unlocked/locked states, descriptions, point values and badge art. If a title auto-matches the wrong set or is not found, open **EDIT RECOMP** and enter its **RETROACHIEVEMENTS GAME ID** (or clear it to auto-match again), then sync; if the ReComp has no match yet, its Metro achievements set or local play milestones are used. RetroAchievements must be supported by the ReComp build itself for unlocks to happen in game; Metro only reads your progress and never changes your RA account.
- **Achievement settings and privacy:** RetroAchievements credentials are saved only in `%APPDATA%\metro-launcher\retroachievements.json` and sent only to `retroachievements.org` and `media.retroachievements.org`; turn **RETROACHIEVEMENTS SYNC** off to stop all requests. Metro achievements are fully local (bundled sets in `electron/achievements/` and `%APPDATA%\metro-launcher\achievements\`), read only local game files (`trophies.log`), and use no external account. RetroAchievements support in ReComps uses their casual (softcore) mode per RetroAchievements' rules.

## Apps tabs (temporarily hidden)

- The MetroX **APPS** tab and the desktop library's **APPS** filter are hidden for now while the built-in **YouTube** and **Netflix** apps are reworked. Apps entries already in a library stay visible under **ALL GAMES**, and the built-in browser-app code and saved profiles stay on disk untouched so the tabs can be switched back on in a later update.
- **Floating keyboard removed:** the MetroX floating controller keyboard added in 0.4.32 has been removed (there is no on-screen keyboard button, R3 shortcut, keyboard window, or text-typing helper). Controller navigation in MetroX and the rest of the launcher is unchanged.

## Wishlist

- The **WISHLIST** tab keeps saved games for the active profile; each card can be moved into the library or removed.
- The same wishlist appears in MetroX as the **WISHLIST** tab, always last in the top navigation bar, with the same cover art, dates, and Steam / Epic Games / GOG prices, plus the **A / Cross** (best price) and **X / Square** (refresh prices) controller shortcuts; MetroX intentionally has no Refresh Prices button. Adding, editing, removing, moving wishlist items into the library, and the **REFRESH PRICES** button stay on the desktop **WISHLIST** page.
- Each wishlist card shows current prices from **Steam**, **Epic Games Store**, and **GOG**, with the lowest available price marked **BEST** and discount/original prices when a store is running a sale. Price rows link to the matching store page.
- Pricing follows the Windows region and currency settings: the country comes from Windows' Home location (falling back to the regional format), the currency comes from that country's Windows region (falling back to the regional format), and price formatting, locale, and time zone come from the regional format. **REFRESH PRICES** re-reads the Windows settings and store prices (cached lookups refresh after 10 minutes).
- Use the pencil button on a wishlist card to edit that individual game's **name** and **cover art** after it has been added. Art can be a URL, a local image embedded through **BROWSE…**, or fetched automatically with **FETCH ART**; changes are saved to the profile's wishlist immediately.

## Desktop shortcuts

- **CREATE DESKTOP SHORTCUT** in a library game's right-click menu creates a Windows shortcut on the desktop that points at **Metro** and passes the game executable to it (`--launch-game="..."`) while keeping the game's own icon and description.
- Desktop shortcuts created by Metro only launch their game through Metro. If Metro is not running, clicking the shortcut starts Metro first and then launches the game; if Metro is already running, including in the notification area, the running instance launches the game. Games still get the same profile, per-game controller mapping, play-time tracking, and save backup handling as games launched from inside Metro.
- Existing Metro desktop shortcuts from older versions are automatically rewritten to launch through Metro the next time Metro starts.

## Requirements

- Windows 10 or 11
- [Node.js](https://nodejs.org) 20 or newer (includes npm)

The original development workspace also contains a portable Node runtime in `.tools\node-v22.14.0-win-x64`. That folder is ignored by Git, so you only need it if you want the bundled runtime; a normal Node.js installation works too.

## Get the code

```powershell
git clone https://github.com/Volt3d-ZA/metro-launcher.git
cd metro-launcher
npm install
```

`node_modules\`, `dist\`, and `.tools\` are ignored by Git, so a fresh clone needs `npm install` before the first run.

## Run it

```powershell
.\start-metro.ps1
```

That starts Vite and the Electron window together. The script uses the bundled runtime in `.tools\` when it exists and otherwise falls back to the `npm` on your PATH. If your PowerShell blocks scripts, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-metro.ps1
```

You can also skip the script entirely with `npm run dev`.

## Build a distributable

```powershell
.\start-metro.ps1 -Command dist
```

or:

```powershell
npm run dist
```

This produces the Windows NSIS installer at `release\Metro-Setup-<version>.exe`. You can also run `npm run build` for a web-only production bundle in `dist/`.

Packaging sets `signAndEditExecutable: false` so electron-builder does not need the macOS symlinks in its signing-tools archive; this matters on machines without Developer Mode / symlink privileges. It does not affect launching or installing the app.

### Publish a release

Bump `version` in `package.json`, then publish to GitHub Releases:

```powershell
$env:GH_TOKEN = gh auth token
npm run publish
```

electron-builder uploads the installer, blockmap, and `latest.yml` to a `v<version>` GitHub release. That release is the update feed for every installed copy of Metro.

## Working on multiple PCs

The repository contains source code only. On every machine:

1. Run `git pull` before you start working.
2. Run `npm install` after pulling dependency changes.
3. Run `git push` when you are finished.

Profiles, libraries, wishlists, achievements, and play time are stored in `%APPDATA%\metro-launcher\` and are not synced by Git. Installers in `dist\` are also local; use GitHub Releases to share builds between machines.

## Where data lives

- `%APPDATA%\metro-launcher\`

Files:

- `profiles.json` — profile list and the active profile
- `library-<profile-id>.json` — each profile's games, achievements, and play time
- `library.json` — legacy v1 library, migrated into the default profile on first run

On the first launch after upgrading from Sail, Metro copies the existing profiles, libraries, wishlists, and achievement cache from `%APPDATA%\sail-launcher\` into the new folder. The old folder is left in place as a backup.

Cover art is embedded into the library file as a data URL, so each profile stays portable as a single file.

When you add a new game without choosing cover art, or use `FETCH ART`, Metro searches for the highest-resolution artwork it can find across the public Steam Store, Epic Games Store, and GOG catalog: Steam's 600x900 `library_600x900_2x` cover first, then Epic's 1200x1600 tall key art, then Steam's 300x450 cover / header, then GOG's portrait cover. Widescreen 16:9 key art for tiles and launch splashes is stored as a URL (`wideArtUrl`) and refreshed automatically: existing library games get one artwork refresh (tracked by `artVersion`) that also upgrades their embedded cover to the higher-resolution version. Saving an edit never downloads art automatically. If there is no close match or the download fails, the game is still added with its generated placeholder art. Open the game's Edit dialog and use `FETCH ART` (or `REFRESH ART` when a cover already exists) to retry the lookup, or `BROWSE…` for your own image.

### Profiles

Click the profile chip at the top right to switch, rename, or delete profiles, or to create a new one. At least one profile is always kept. Switching profiles loads that profile's library, favorites, achievements, and stats.

### Achievements and play time

Metro can show the real achievement list for a game by using the same local-file approach as **Achievement Watcher**. No Steam API key, account link, or cloud service is required.

- Achievement names, descriptions, and hidden flags come from the game's public Steam Community achievements page. Metro uses one static trophy icon and never downloads or displays per-achievement artwork.
- Unlock state comes from Steam's local `UserGameStats_*.bin` change signal, or from local emulator save files in the standard Achievement Watcher locations (Goldberg, CODEX, EMPRESS, SKIDROW, SmartSteamEmu, CreamAPI, Reloaded, and the game's own folder).
- Games are matched to a Steam AppID automatically by title. The AppID is stored on the game and can also be entered manually in the Add Game dialog.
- Metro checks for changes every 15 seconds while a game is running, and every few minutes otherwise. **SYNC ACHIEVEMENTS** forces an immediate check. New unlocks show a toast.
- `achievement-cache\schema-<appid>.json` stores the public achievement definitions for seven days so Metro does not re-download them constantly.

Until a local unlock file exists, Metro shows the full achievement list from Steam Community with every achievement locked. Once the game writes its achievement file, Metro updates the unlock state and removes the local play-time milestones. Private Steam profiles still show the achievement list, but their unlock state cannot be read from Steam Community.

The old **AUTO** milestones remain for games with no Steam match: 1 hour played, 5 hours played, 10 hours played, and adding the game to favorites. Metro does not count launches. All achievements are stored per profile, and unlocks show a toast when they happen.

Play time is measured from process start to process exit and added to the game's total when the game closes. It is approximate: games that exit immediately into a launcher process, or that are still running when Metro closes, will not accumulate the full session. `.bat` and `.cmd` entries are launched through `cmd.exe` so their play time can still be tracked. While a game is running, its play button changes to **STOP**, which force-closes the game's process tree.

### Save Backup

Metro includes a **Save Backup** tab on the Settings page. It is Metro-native: backups are limited to saves for games that are in the selected profile's Metro library, so it never copies unrelated files from the rest of the PC.

- Choose the Metro profile to back up, then pick a destination on a drive other than `C:`. Backups are stored as normal folders.
- **SCAN LIBRARY SAVES** finds matching save locations only for games in that profile's library. Metro checks Steam `userdata` folders (`remote` and app folders) by Steam App ID, Steam emulator save folders, save-like folders inside each game's install directory, and this Windows user's Documents, Saved Games, and AppData folders by game title/folder name.
- **BACK UP NOW** copies the matched save folders/files into a group folder per game. Every backup includes a `manifest.txt` with the original locations, and games with no detectable saves are skipped.
- After a game exits, Metro automatically backs up that game's saves into the destination folder as a separate `Metro Backup - <profile> - <game> - <timestamp>` folder. A confirmation icon appears next to the game's play button when the backup succeeds; click it to open the backup folder. If no destination is set, automatic backups are skipped.
- **OPEN BACKUPS** opens the destination folder in Explorer.
- Restoring is a manual copy back from the backup folder: close the game, then copy the saved folders/files to their original paths listed in `manifest.txt`. Metro never modifies or deletes the live saves during a backup.

Save Backup is fully local and offline. It does not modify or delete save files during a backup.

## Notes

- Metro is an independent project. It uses a Steam-like layout and color palette but does not include Steam's logo or other proprietary assets. It does not connect to your Steam account or use a Steam Web API key. It reads public Steam Store/Community metadata and the achievement files that Steam or a Steam emulator writes locally.
- Launching a game uses the executable path you provide. If a game needs launch options or a working directory other than its own folder, that can be added in a later version.
- Closing the window hides Metro to the notification area. Double-click the tray icon to reopen it, or right-click and choose **Exit Metro**. The tray icon is removed before the process finishes shutting down.
- Metro runs as a normal user. The installer asks for administrator rights so it can stop a running copy and, when upgrading from 0.2.6, remove that version's startup task and move the **Run on startup** choice back to the standard `HKCU\...\Run` entry.
- **Run on startup** registers Metro in two independent places: the `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` entry (with a quoted path, so it also works for Windows profiles whose folder name contains spaces) and a `Metro.lnk` shortcut in the user's Startup folder. Explorer processes the Startup folder separately from the legacy run list, so Metro still starts at sign-in on PCs where a policy, OEM tool, or startup optimizer ignores the Run key. Both pass `--startup`; if both fire, the second process exits through the single-instance lock without opening a second window or tray icon.
- Metro also saves the startup choice in `preferences.json`. On every launch it checks both entries and rebuilds a missing, unquoted, outdated, or misplaced one. A Task Manager disable flag (`StartupApproved`) is an explicit user choice: Metro removes the other entry and leaves the flag alone, and Settings shows a hint so it can be re-enabled by toggling Run on startup off and on. Startup decisions, login launches, crashes, and exit codes are logged to `startup.log` in the same folder for troubleshooting, and the installer reads a `startup-enabled` marker (which records `enabled` or `disabled`) so an upgrade restores both entries without re-enabling startup the user turned off.
- Installs that lost startup before 0.2.12 stored an inferred "off", so 0.2.12 re-enables startup once for those existing installs. An explicit off recorded by the Settings toggle in `startup.log` is respected instead.
- Version 0.2.13 adds the Startup folder shortcut for all existing installs. When upgrading, the installer recreates both entries if the `startup-enabled` marker says startup was on, so the very next sign-in uses the shortcut even if the Run key is being ignored on that PC.
- **Launch into MetroX** appears below **Run on startup** in both the launcher's **Settings → SYSTEM** and the MetroX control deck. When enabled, every Metro launch (including Windows sign-in with `--startup`) opens MetroX fullscreen as soon as the launcher finishes loading, and it takes priority over **Start minimized**. Leave it off to open the normal launcher library as before.
- **Start minimized** skips the startup popup and main window so Metro opens in the notification area, unless **Launch into MetroX** is enabled.
- The UI can also be opened in a normal browser at `http://localhost:5173` for design work; in that mode it stores the library in `localStorage` and simulates launching.
- Controller hint artwork comes from community button sheets stored in `build/controllers/`: the Xbox glyphs and the **PlayStation 5 Button Icons & Controls** sheet by Zacksly Game Assets (CC BY). The `build/extract-*-glyphs.ps1` scripts regenerate the transparent PNGs in `src/assets/controllers/`.
