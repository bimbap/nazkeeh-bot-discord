# Nazkeeh Guard (`v3.4.0`)

Modern community Discord bot built with **`discord.js` v14 (Components V2)**, **Node.js 20+**, **PostgreSQL**, and **`@discordjs/voice` v0.19** (DAVE E2EE + `libsodium` + native `OggOpus`).

Inspired by the original [`Ikkaru/Nazkeeh-Bot-v13`](https://github.com/Ikkaru/Nazkeeh-Bot-v13), completely rebuilt with clean categorized slash commands, native divider UI cards, interactive dropdown menus, and a bilingual **Indonesian / English** weighted context-index persona.

## Highlights

- **Native Components V2 UI**: Clean Dyno-style `ContainerBuilder` + `SeparatorBuilder` dividers + `SectionBuilder` thumbnails + muted `-#` footers (zero `─────` ASCII dashes).
- **13 Clean Categorized Command Groups**: Neat `/category [menu]` single-row choice pickers & subcommands, permission-gated visibility (staff commands hidden from regular members), plus customizable **`n!`** text prefix.
- **Interactive Dropdowns & Buttons**: Inspect menus for `/server info`, `/user info`, `/myinfo`, `/level leaderboard`, `/help`, and `/music` transport buttons + quick volume/loop select menu.
- **Bilingual Weighted Context-Index Persona**: Understands **Indonesian & English** intents (roasts/banter, campus/thesis, gaming, sleep, food/coffee, mood, questions, `A atau B` choices, greetings) with anti-repeat memory per channel — plus optional **ambient replies** to plain greetings (`Halo`, `Hi`, `Hello`, `Assalamualaikum`) and custom image triggers.
- **Modern Voice Streaming**: `@discordjs/voice` `0.19.2` + `@snazzah/davey` (DAVE E2EE) + `libsodium-wrappers` + `yt-dlp` (`--js-runtimes node`) + automatic **SoundCloud fallback** + live `/music volume` (`1–150%`) + playful kick/mute/unmute/move reactions.
- **Restart-Safe PostgreSQL Storage**: All 10 tables live inside an isolated `discord_bot` schema with a strict `pg.Pool({ max: 3 })` footprint.

## Command Groups (13 Top-Level Slash Commands)

| Command | Subcommands & Description |
|---|---|
| **`/bot [menu]`** | Single-row choice picker: `About`, `Stats`, `Features`, `Changelog` |
| **`/server [menu]`** | Single-row choice picker: `Info`, `Status`, `Icon`, `Roles`, `Emojis` (with inspect dropdown) |
| **`/user [menu]`** | Single-row choice picker: `Info`, `Rank`, `Avatar`, `Banner` (+ optional `target` & permission-aware inspect dropdown) |
| **`/myinfo [menu]`** | Personal self-inspection dashboard: `Overview`, `Level`, `Roles`, `Permissions`, `Warnings` (private), `Media` |
| **`/music [action]`** | Single-row choice picker: `Play`, `Pause`, `Skip`, `Stop`, `Queue`, `Now Playing`, `Shuffle`, `Volume`, `Loop`, `Remove` |
| **`/level [menu]`** | Single-row choice picker: `Rank`, `Leaderboard`, `Daily`, `Rewards` |
| **`/poll`** | Interactive button polls (2–4 options) — public for all members |
| **`/fun [menu]`** | Single-row choice picker: `AFK`, `Gun meme` |
| **`/help`** | Interactive Components V2 Command Center (hides staff categories if caller lacks perms) |
| **`/mod`** | *Staff only (`Moderate Members`)*: `warn-*`, `purge`, `timeout`, `untimeout`, `kick`, `ban`, `unban`, `announce`, `broadcast`, `say`, `slowmode`, `lock`, `unlock`, `nick`, `role`, `addemoji`, `embed` |
| **`/setup`** | *Admin (`Manage Server`)*: `prefix-set/check`, `welcome-*`, `auditlog-*`, `autorole-*`, `tempvc-*`, `level-reward-*`, `xp-*`, `rolepanel` |
| **`/chatter`** | *Admin (`Manage Server`)*: `toggle`, `ambient-toggle`, `add [image_url]`, `remove`, `list` |
| **`/giveaway`** | *Admin (`Manage Server`)*: `start`, `end`, `reroll` |

> **Text Prefix:** Default is **`n!`** (e.g., `n!help`, `n!play`, `n!rank`, `n!purge`). Change per server with `/setup prefix-set` or `n!prefix <new>`.

## Quick Start

### 1. Prerequisites
- **Node.js** `>= 20` (tested on Node 24 LTS)
- **PostgreSQL** `15+` (schema auto-created via `schema.sql` on startup)
- **`ffmpeg`** and **`yt-dlp`** in `PATH` (for `/music play`)

### 2. Install & Configure
```bash
git clone https://github.com/bimbap/nazkeeh-bot-discord.git
cd nazkeeh-bot-discord
npm install
cp .env.example .env
```

Edit `.env`:
```env
DISCORD_TOKEN=your_bot_token_here
DISCORD_CLIENT_ID=your_application_client_id
DISCORD_GUILD_ID=optional_guild_id_for_instant_sync
DATABASE_URL=postgresql://user:password@host:5432/dbname
```

> Enable **Server Members Intent** and **Message Content Intent** under **Discord Developer Portal → Bot → Privileged Gateway Intents**.

### 3. Verify, Deploy Slash Commands & Run
```bash
npm test
npm run deploy-global   # Global deploy (unlocks Supports Commands </> badge)
# or: npm run deploy-commands  (instant guild-scoped sync during testing)
npm start
```

### 4. Linux / Ubuntu Helper Scripts
```bash
chmod +x scripts/*.sh
bash scripts/install.sh   # Installs prod deps, ffmpeg & yt-dlp
bash scripts/init-db.sh   # Applies isolated discord_bot schema manually
```

## Database Schema (`discord_bot.*`)

10 isolated tables created automatically on startup:
`warnings`, `guild_settings`, `user_levels`, `level_roles`, `xp_ignored_channels`, `custom_replies`, `afk_users`, `temp_voice_channels`, `polls`, `giveaways`.

## License

MIT © [bimbap](https://github.com/bimbap)
