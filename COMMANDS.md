# Command Reference

Nazkeeh Guard supports **slash commands** (`/`) and a **customizable text prefix** (default: `n!`).  
Staff and admin commands are hidden automatically from members who lack the required Discord permissions.

## Member Commands

| Command | Options / Choices | Description |
|---|---|---|
| `/bot` | `menu`: `About`, `Stats`, `Features`, `Changelog` | Bot overview, live latency/uptime, capabilities, and release notes. |
| `/server` | `menu`: `Info`, `Status`, `Icon`, `Roles`, `Emojis` | Server details, system health, icon, role list, and custom emojis. |
| `/user` | `menu`: `Info`, `Rank`, `Avatar`, `Banner` · `target` (optional) | Inspect a member profile, XP progress, avatar, or banner. |
| `/myinfo` | `menu`: `Overview`, `Level`, `Roles`, `Permissions`, `Warnings`, `Media` | Personal dashboard. `Warnings` is shown privately. |
| `/music` | `action`: `Play`, `Pause`, `Skip`, `Stop`, `Queue`, `Now Playing`, `Shuffle`, `Volume`, `Loop`, `Remove` · `query` · `number` | Voice music playback and queue controls. |
| `/level` | `menu`: `Rank`, `Leaderboard`, `Daily`, `Rewards` · `user` (optional) | Check XP rank, view top leaderboard, claim daily streak, or see reward roles. |
| `/poll` | `question` · `option1`–`option4` | Post an interactive button poll (2–4 options). |
| `/fun` | `menu`: `AFK`, `Gun` · `reason` · `user` | Set an AFK status or generate an avatar meme. |
| `/help` | — | Interactive command center filtered to your permissions. |

## Staff & Admin Commands

Visible only to members with the required Discord permissions.

| Command | Required Permission | Actions |
|---|---|---|
| `/mod` | `Moderate Members` *(per-action checks apply)* | `warn-add`, `warn-list`, `warn-clear`, `purge`, `timeout`, `untimeout`, `kick`, `ban`, `unban`, `announce`, `broadcast`, `say`, `slowmode`, `lock`, `unlock`, `nick`, `role`, `addemoji`, `embed` |
| `/setup` | `Manage Server` | `prefix-set`, `prefix-check`, `welcome-*`, `auditlog-*`, `autorole-*`, `tempvc-*`, `level-reward-*`, `xp-ignore`, `xp-unignore`, `rolepanel` |
| `/chatter` | `Manage Server` | `toggle`, `ambient-toggle`, `add`, `remove`, `list` |
| `/giveaway` | `Manage Server` | `start`, `end`, `reroll` |

## Text Prefix Commands

Default prefix: **`n!`** *(change per server via `/setup prefix-set` or `n!prefix <new>`)*.

| Group | Commands |
|---|---|
| **General** | `help` (`h`), `ping`, `bot [about\|stats\|features\|changelog]`, `server [info\|icon\|roles\|emojis\|channels]` |
| **Profile & XP** | `myinfo [overview\|level\|roles\|permissions\|warnings\|media]`, `user [@user]`, `rank [@user]`, `lb` (`leaderboard`), `daily`, `afk [reason]` |
| **Music** | `play` (`p`) `<query>`, `pause`, `skip` (`s`), `stop`, `queue` (`q`), `np`, `vol` (`volume`) `[1-150]`, `shuffle`, `loop <off\|track\|queue>` |
| **Staff** *(permission-checked)* | `prefix [new]`, `purge` (`clear`) `<1-100>`, `warn <@user> <reason>`, `warnings <@user>`, `timeout <@user> <min> [reason]`, `untimeout <@user>`, `kick <@user> [reason]`, `ban <@user> [reason]`, `slowmode <0-21600>`, `lock [reason]`, `unlock`, `say <msg>`, `announce <title> \| <msg>`, `nick <@user> [nick]` |
