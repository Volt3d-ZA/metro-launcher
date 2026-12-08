Known Issues: 

Not all games fetch SAVE DATA.

Some Games does not launch when pressing the play button.

When wanting to back up save data, EPERM Error

# Sail

A Windows-only desktop game launcher for games already installed on your computer. It has a Steam-inspired interface (dark navy chrome, library rail, hero detail view, play button) with original branding and placeholder artwork.

## Download

The main distribution channel is [GitHub Releases](https://github.com/Volt3d-ZA/sail-launcher/releases/latest). Download the latest `Sail-Setup-<version>.exe` and run it.

Installed copies of Sail update themselves: Sail checks GitHub for a newer release shortly after launch and every few hours, downloads it in the background, and asks you to restart when it is ready. You can also check manually from **Settings → SYSTEM → UPDATES** or the tray menu.

## Features (v1)

- Add games by browsing for their executable, or paste a path manually
- Automatic cover art on add from public Steam Store metadata, with manual retry/refresh or your own local image
- Launch games directly from the library
- Centered desktop **Launching Sail** notification that tracks real startup progress and closes as soon as the launcher is ready
- Automatic updates from GitHub Releases, with in-app progress and restart prompt
- Search, filter by favorites / recently played, sort alphabetically
- Favorite or edit a game from the star and gear buttons on its cover art
- Right-click any game in the sidebar for play, create desktop shortcut, favorite, and remove actions
- Game details panel with the description, genres, and 3 “Sneak Peek” screenshots from the public Steam Store (fetched automatically and saved with the game)
- Track last played date and total play time automatically
- Save Backup tab for backing up saves for games in your Sail library, with folder backups, per-profile selection, and automatic per-game backups when a game exits
- Per-game achievements imported from local Steam/emulator data, with automatic play milestones when no Steam match exists
- Multiple local profiles with separate libraries, favorites, achievements, and play time
- Edit or remove library entries (game files are never deleted)
- Library persists in the OS user data folder
- Frameless window with custom minimize / maximize / close controls
- Only one Sail instance runs at a time; launching Sail again brings the existing window forward instead of adding another tray icon
- Close button hides Sail to the system tray; double-click the tray icon to reopen, or right-click it and choose Exit Sail to shut down (a "Closing Sail" popup stays up until the process ends)

## Requirements

- Windows 10 or 11
- [Node.js](https://nodejs.org) 20 or newer (includes npm)

The original development workspace also contains a portable Node runtime in `.tools\node-v22.14.0-win-x64`. That folder is ignored by Git, so you only need it if you want the bundled runtime; a normal Node.js installation works too.

## Get the code

```powershell
git clone https://github.com/Volt3d-ZA/sail-launcher.git
cd sail-launcher
npm install
```

`node_modules\`, `dist\`, and `.tools\` are ignored by Git, so a fresh clone needs `npm install` before the first run.

## Run it

```powershell
.\start-sail.ps1
```

That starts Vite and the Electron window together. The script uses the bundled runtime in `.tools\` when it exists and otherwise falls back to the `npm` on your PATH. If your PowerShell blocks scripts, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-sail.ps1
```

You can also skip the script entirely with `npm run dev`.

## Build a distributable

```powershell
.\start-sail.ps1 -Command dist
```

or:

```powershell
npm run dist
```

This produces the Windows NSIS installer at `release\Sail-Setup-<version>.exe`. You can also run `npm run build` for a web-only production bundle in `dist/`.

Packaging sets `signAndEditExecutable: false` so electron-builder does not need the macOS symlinks in its signing-tools archive; this matters on machines without Developer Mode / symlink privileges. It does not affect launching or installing the app.

### Publish a release

Bump `version` in `package.json`, then publish to GitHub Releases:

```powershell
$env:GH_TOKEN = gh auth token
npm run publish
```

electron-builder uploads the installer, blockmap, and `latest.yml` to a `v<version>` GitHub release. That release is the update feed for every installed copy of Sail.

## Working on multiple PCs

The repository contains source code only. On every machine:

1. Run `git pull` before you start working.
2. Run `npm install` after pulling dependency changes.
3. Run `git push` when you are finished.

Profiles, libraries, wishlists, achievements, and play time are stored in `%APPDATA%\sail-launcher\` and are not synced by Git. Installers in `dist\` are also local; use GitHub Releases to share builds between machines.

## Where data lives

- `%APPDATA%\sail-launcher\`

Files:

- `profiles.json` — profile list and the active profile
- `library-<profile-id>.json` — each profile's games, achievements, and play time
- `library.json` — legacy v1 library, migrated into the default profile on first run

Cover art is embedded into the library file as a data URL, so each profile stays portable as a single file.

When you add a new game without choosing cover art, Sail searches the public Steam Store by the game name and embeds the matching library image. Saving an edit never downloads art automatically. If there is no close match or the download fails, the game is still added with its generated placeholder art. Open the game's Edit dialog and use `FETCH ART` (or `REFRESH ART` when a cover already exists) to retry the lookup, or `BROWSE…` for your own image.

### Profiles

Click the profile chip at the top right to switch, rename, or delete profiles, or to create a new one. At least one profile is always kept. Switching profiles loads that profile's library, favorites, achievements, and stats.

### Achievements and play time

Sail can show the real achievement list for a game by using the same local-file approach as **Achievement Watcher**. No Steam API key, account link, or cloud service is required.

- Achievement names, descriptions, and hidden flags come from the game's public Steam Community achievements page. Sail uses one static trophy icon and never downloads or displays per-achievement artwork.
- Unlock state comes from Steam's local `UserGameStats_*.bin` change signal, or from local emulator save files in the standard Achievement Watcher locations (Goldberg, CODEX, EMPRESS, SKIDROW, SmartSteamEmu, CreamAPI, Reloaded, and the game's own folder).
- Games are matched to a Steam AppID automatically by title. The AppID is stored on the game and can also be entered manually in the Add Game dialog.
- Sail checks for changes every 15 seconds, and **SYNC ACHIEVEMENTS** forces an immediate check. New unlocks show a toast.
- `achievement-cache\schema-<appid>.json` stores the public achievement definitions for seven days so Sail does not re-download them constantly.

Until a local unlock file exists, Sail shows the full achievement list from Steam Community with every achievement locked. Once the game writes its achievement file, Sail updates the unlock state and removes the local play-time milestones. Private Steam profiles still show the achievement list, but their unlock state cannot be read from Steam Community.

The old **AUTO** milestones remain for games with no Steam match: 1 hour played, 5 hours played, 10 hours played, and adding the game to favorites. Sail does not count launches. All achievements are stored per profile, and unlocks show a toast when they happen.

Play time is measured from process start to process exit and added to the game's total when the game closes. It is approximate: games that exit immediately into a launcher process, or that are still running when Sail closes, will not accumulate the full session. `.bat` and `.cmd` entries are launched through `cmd.exe` so their play time can still be tracked. While a game is running, its play button changes to **STOP**, which force-closes the game's process tree.

### Save Backup

Sail includes a **Save Backup** tab on the Settings page. It is Sail-native: backups are limited to saves for games that are in the selected profile's Sail library, so it never copies unrelated files from the rest of the PC.

- Choose the Sail profile to back up, then pick a destination on a drive other than `C:`. Backups are stored as normal folders.
- **SCAN LIBRARY SAVES** finds matching save locations only for games in that profile's library. Sail checks Steam `userdata` folders (`remote` and app folders) by Steam App ID, Steam emulator save folders, save-like folders inside each game's install directory, and this Windows user's Documents, Saved Games, and AppData folders by game title/folder name.
- **BACK UP NOW** copies the matched save folders/files into a group folder per game. Every backup includes a `manifest.txt` with the original locations, and games with no detectable saves are skipped.
- After a game exits, Sail automatically backs up that game's saves into the destination folder as a separate `Sail Backup - <profile> - <game> - <timestamp>` folder. A confirmation icon appears next to the game's play button when the backup succeeds; click it to open the backup folder. If no destination is set, automatic backups are skipped.
- **OPEN BACKUPS** opens the destination folder in Explorer.
- Restoring is a manual copy back from the backup folder: close the game, then copy the saved folders/files to their original paths listed in `manifest.txt`. Sail never modifies or deletes the live saves during a backup.

Save Backup is fully local and offline. It does not modify or delete save files during a backup.

## Notes

- Sail is an independent project. It uses a Steam-like layout and color palette but does not include Steam's logo or other proprietary assets. It does not connect to your Steam account or use a Steam Web API key. It reads public Steam Store/Community metadata and the achievement files that Steam or a Steam emulator writes locally.
- Launching a game uses the executable path you provide. If a game needs launch options or a working directory other than its own folder, that can be added in a later version.
- Closing the window hides Sail to the notification area. Double-click the tray icon to reopen it, or right-click and choose **Exit Sail**. The tray icon is removed before the process finishes shutting down.
- The UI can also be opened in a normal browser at `http://localhost:5173` for design work; in that mode it stores the library in `localStorage` and simulates launching.
