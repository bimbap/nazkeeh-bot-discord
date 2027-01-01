# Command Reference

Nazkeeh Guard supports **slash commands** (`/`) and a **customizable text prefix** (default: `n!`).  
Staff and admin commands are hidden automatically from members who lack the required Discord permissions.

## Member Commands

| Command | Options / Choices | Description |
|---|---|---|
| `/bot` | `menu`: `About`, `Stats`, `Features` | Bot overview, live latency/uptime, and capabilities. |
| `/server` | `menu`: `Info`, `Status`, `Icon`, `Roles`, `Emojis`, `Role Info`, `Member Count` · `role` | Server details, system health, role inspection, and member counts. |
| `/user` | `menu`: `Info`, `Rank`, `Avatar`, `Banner` · `target` | Inspect a member profile, XP progress, avatar, or banner. |
| `/myinfo` | `menu`: `Overview`, `Level`, `Roles`, `Permissions`, `Warnings`, `Media` | Personal dashboard. `Warnings` is shown privately. |
| `/roles` | `list`, `join`, `leave` | Browse and toggle self-assignable roles. |
| `/music` | `join`, `leave`, `play`, `pause`, `skip`, `replay`, `previous`, `stop`, `queue`, `nowplaying`, `shuffle`, `volume`, `loop`, `remove`, `autoplay`, `move`, `lyrics` | Native `@discordjs/opus` 128kbps single-pass Raw PCM (opt-in Lavalink v4.2+ via `LAVALINK_ENABLED=true`), multi-platform sources (up to **200** playlist tracks), 25-result search picker, queue controls, replay/previous history (30m cache), autoplay, and separate Romaji/ID lyrics card. |
| `/speak` | `join`, `say`, `voice`, `channel`, `auto`, `unbind`, `stop` | Neural text-to-speech in voice (default Indonesian male, auto-binds active VC text chat, queues TTS after music finishes, TikTok Neural TTS + Google TTS fallback). Renamed from `/tts` to avoid colliding with Discord built-in `/tts`. |
| `/level` | `menu`: `Rank`, `Leaderboard`, `Daily`, `Rewards` · `user` | Check XP rank, leaderboard, 10-day ascending daily streak (`+150`–`+750 XP`), active XP boost events, tiered chat XP (`10–15` / `25–40` / `30–55`), and reward roles. |
| `/remind` | `set`, `list`, `cancel` | Schedule restart-safe personal reminders (`1m`–`30d`). |
| `/highlight` | `add`, `list`, `remove`, `clear` | Get DM alerts when subscribed keywords are mentioned (private channels excluded). |
| `/snipe` | `type`: `Deleted`, `Edited` | View the most recently deleted or edited message in this channel. |
| `/suggest` | `submit`, `review` | Post a suggestion card for voting (or approve/deny as staff). |
| `/report` | `user`, `reason`, `[severity]`, `[evidence]` | Submit a private member report to staff with Acknowledge/Dismiss buttons. |
| `/confess` | `submit`, `reveal` *(staff)* | Post an anonymous confession (opt-in channel); staff can audit author by ID. |
| `/social` | `rep`, `rep-board`, `marry`, `divorce`, `badges` | Reputation points (12h cooldown), marriage proposals, and dynamic achievement badges. |
| `/game` | `trivia`, `tf`, `scramble`, `hangman`, `guess`, `wyr`, `tictactoe`, `minesweeper`, `connect4`, `stats`, `leaderboard` | Play 9 interactive mini-games with `110+` trivia, `50+` T/F, `120+` words, anti-repeat, win streaks & leaderboard. |
| `/birthday` | `set`, `view`, `remove`, `upcoming` | Save your birthday and see upcoming server birthdays. |
| `/tag` | `name` *(live autocomplete)* | View a server snippet/FAQ or list all tags. |
| `/poll` | `question` · `option1`–`option4` | Post an interactive button poll (2–4 options). |
| `/fun` | `afk`, `gun`, `8ball`, `flip`, `rps`, `color` | AFK status, avatar meme, 8-ball, coin flip, interactive RPS, and color preview. |
| `/help` | `command` *(live autocomplete)* | Interactive command center filtered to your permissions. |

## Staff & Admin Commands

Visible only to members with the required Discord permissions.

| Command | Required Permission | Actions |
|---|---|---|
| `/mod` | `Moderate Members` *(per-action checks apply)* | **6 groups (`37` subs):** `member` (`timeout`, `untimeout`, `kick`, `ban`, `unban`, `softban`, `tempban`, `nick`, `role`, `moderations`, `listmods`) · `warn` (`add`, `list`, `clear`) · `channel` (`purge`, `nuke`, `slowmode`, `lock`, `unlock`) · `voice` (`move`, `mute`, `unmute`, `deafen`, `undeafen`, `kick`) · `xp` (`add`, `remove`, `set`, `reset`, `boost`, `boost-stop`, `daily-reset` — sends Maki card on level-up & auto-revokes roles above new level) · `server` (`announce`, `broadcast`, `say`, `embed`, `addemoji`) |
| `/automod` | `Manage Server` | `status`, `invites`, `mentions`, `spam`, `word-add`, `word-remove` |
| `/autorole` | `Manage Server` | `status`, `add` *(multi, delay, humans-only)*, `remove`, `persist-toggle`, `persist-clear` |
| `/automessage` | `Manage Server` | `add`, `list`, `remove` *(repeating scheduled messages)* |
| `/modules` | `Manage Server` | **21 subcommands:** `status`, `suggest`, `counting`, `warn-escalation-set`, `honeypot`, `booster`, `birthday`, `weekly`, `weekly-run`, `voicexp-toggle`, `music-channel`, `report-channel`, `confess`, `qotd`, `wordchain`, `anniversary`, `xp-bonuses`, `levelup-channel`, `holidays` *(optional `ping_everyone`)*, `holidays-upcoming`, `holidays-preview` |
| `/setup` | `Manage Server` | **18 subcommands:** `status`, `prefix-set`, `music-volume-set`, `welcome`, `goodbye`, `auditlog`, `autorole`, `tempvc`, `starboard` *(unified `enabled` toggles)*, `selfrole-add/remove`, `level-reward-add/remove`, `xp-ignore/unignore`, `rolepanel`, `verify-panel`, `ticket-panel` |
| `/chatter` | `Manage Server` | `toggle`, `ambient-toggle`, `ai-toggle`, `ai-channel`, `mode`, `add`, `remove`, `list`, `tag-set`, `tag-delete` |
| `/giveaway` | `Manage Server` | `start`, `end`, `reroll` |
| `/logs` | `Manage Server` | `status`, `set`, `clear`, `toggle` *(incl. `voice_media`)*, `ignore`, `unignore`, `test`, `case`, `cases`, `reason` |

## Text Prefix Commands

Default prefix: **`n!`** *(change per server via `/setup prefix-set` or `n!prefix <new>`)*.

| Group | Commands |
|---|---|
| **General** | `help` (`h`), `ping`, `bot [about\|stats\|features]`, `server` (`serverinfo`) `[info\|icon\|roles\|emojis\|channels]`, `membercount` (`mc`) |
| **Profile & XP** | `myinfo [overview\|level\|roles\|permissions\|warnings\|media]`, `user` (`userinfo`) `[@user]`, `roles` (`selfroles`), `rep <@user>`, `badges [@user]`, `rank [@user]`, `lb` (`leaderboard`), `daily`, `afk [reason]`, `remind <delay> <msg>`, `tag [name]`, `snipe`, `editsnipe` |
| **Fun & Games** | `8ball <question>`, `flip` (`coinflip`), `color [hex]`, `game [sub]`, `trivia [cat]`, `tf`, `scramble`, `hangman`, `ttt [@user]`, `wyr` |
| **Music** | `join` (`connect`), `leave` (`dc`, `disconnect`), `play` (`p`) `<url\|query>`, `search <query>`, `pause`, `skip` (`s`), `replay` (`restart`, `again`), `prev` (`previous`, `back`) `[1-10]`, `stop`, `queue` (`q`), `np`, `vol` (`volume`) `[1-150]`, `shuffle`, `loop <off\|track\|queue>`, `autoplay` (`ap`) `[on\|off]`, `move` (`top`) `<pos>`, `remove` (`rm`) `<pos>`, `lyrics` (`ly`) `[query]`, `tts` / `speak` `<join\|text\|channel [#ch\|auto]\|unbind\|stop>` |
| **Staff** *(permission-checked)* | `prefix [new]`, `logs [status\|set\|toggle\|case\|cases\|reason\|test]`, `sync`, `@Bot perintah / tolong <aksi\|list>` *(full core: mod, voice move/mute/deaf/kick/mute-all, channel CRUD & clone, category clone, role CRUD & align, giveaway, poll, music/TTS, holidays / hari besar, logs & cases, 9 games, snipe, info)*, `purge` (`clear`) `<1-100>`, `nuke [#ch] [reason]`, `xp <add|remove|set|reset|boost|daily-reset> ...`, `resetdaily <@user>`, `warn <@user> <reason>`, `warns <@user>`, `timeout` (`mute`) `<@user> <min> [reason]`, `untimeout` (`unmute`) `<@user>`, `kick <@user> [reason]`, `ban <@user> [reason]`, `softban <@user> [reason]`, `tempban <@user> <dur> [reason]`, `slowmode <0-21600>`, `lock [reason]`, `unlock`, `say <msg>`, `announce <title> \| <msg>`, `nick <@user> [nick]` |
