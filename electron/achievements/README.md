# Metro Achievements — set format and pipe protocol

Metro's ReComp achievements are fully local. A set is a JSON file in this folder
(`electron/achievements/*.json`, bundled with Metro) or in
`%APPDATA%\metro-launcher\achievements\*.json` (extra sets or overrides; a user file with
the same `id` replaces the bundled one).

## Set file (format 1)

```json
{
  "format": 1,
  "id": "bloodborne",
  "name": "Bloodborne",
  "titles": ["Bloodborne"],
  "platforms": ["PlayStation 4"],
  "repos": ["Awakenchan/LanternEngine"],
  "detect": { "trophiesLog": true },
  "achievements": [
    {
      "id": 1,
      "name": "Yharnam Sunrise",
      "description": "You lived through the hunt, and saw another day.",
      "points": 25,
      "type": "win",
      "event": "beat_boss",
      "trigger": "0xH0010=7",
      "native": 12,
      "trophy": 1
    }
  ]
}
```

- `titles` — original game titles that match the ReComp entry (the catalog title or the
  library title). `platforms` — original platform names from the catalog (optional).
  `repos` — `owner/repo` from recomp.party that this set is written for (optional; a
  matching repo wins over title-only matches, and a set with `repos` will not be used for
  another project of the same game).
- `detect.trophiesLog` — read the game's own `trophies.log` (Awakenchan/LanternEngine
  writes `<trophy-id> <unix-time>` lines into its saves/user folder) on sync/launch and
  while the game runs.
- Achievement fields:
  - `id` (number, required), `name`, `description`, `points` (5/10/25/50 scale),
    `type` (`progression`, `win`, `missable` or empty).
  - `event` — event name the game fires (see pipe below).
  - `trigger` — an rcheevos condition string (memory rule). The game's runtime evaluates
    it; Metro sends the rules to the game when it connects.
  - `native` — native achievement id (Xbox / runtime ids) that maps to this entry.
  - `trophy` — id in `trophies.log` when it differs from `id`.

## Pipe protocol

For every ReComp launch Metro opens a local named pipe and sets both
`RL_SESSION` and `METRO_ACH_SESSION` to it. One JSON object per line, in both
directions:

Game → Metro:

| `t` | Fields | Meaning |
| --- | --- | --- |
| `hello` | `sdk`, `console`, `memory`, `game?`, `version?` | Sent once on connect. `"sdk": "metro"` asks for the full set (+ unlocks) in reply; a numeric `sdk` gets the Recomp Achievements SDK reply (`quiet` + `list`). |
| `native_list` | `achievements: [{id, title, description, gamerscore}]` | Names reported by the game's runtime. Unmapped ids become dynamic Metro achievements (works without a set). |
| `unlock` | `id`, `frame?` | A set achievement (memory rule) unlocked by numeric id. |
| `event` | `name`, `frame?`, `earlier?` | A named event fired by the game; mapped to the set achievement with that `event`. |
| `native` | `id`, `frame?`, `earlier?` | A native achievement unlocked; mapped to the set entry with `native: id`, or to the dynamic native entry. |
| `progress`, `presence`, `lboard`, `lboard_start`, `lboard_cancel`, `save_loaded`, `casual`, `broken`, `list_ok`, `mem` | — | Accepted and ignored (except `earlier` on unlocks, which is recorded without a popup). |

Metro → game:

| `t` | Fields | Meaning |
| --- | --- | --- |
| `quiet` | — | Sent after a numeric-`sdk` `hello`; the game's own unlock toasts stay quiet while Metro shows its own. |
| `list` | `achievements: [{id, trigger}]`, `unlocked: [ids]` | Memory rules from the set (entries with `trigger`), minus already unlocked ids. |
| `achievements` | `listId`, `achievements: [{id, name, description, points, type, event, trigger}]`, `unlocked: [ids]` | Sent after `{"t":"hello","sdk":"metro"}`. |
