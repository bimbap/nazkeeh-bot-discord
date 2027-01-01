<p align="center">
  <img src="./public/assets/nazkeeh-avatar-readme.gif" width="128" alt="Nazkeeh Guard Avatar" />
</p>

<p align="center">
  <img src="./public/assets/nazkeeh-banner-cozy-animated-680x240.gif" width="680" alt="Nazkeeh Guard Banner" />
</p>

<h1 align="center">Nazkeeh Guard</h1>

<p align="center">
  <img src="https://img.shields.io/badge/Version-v3.40.7-5865F2" alt="Version v3.40.7" />
  <img src="https://img.shields.io/badge/Discord.js-v14-5865F2" alt="Discord.js v14" />
  <img src="https://img.shields.io/badge/Node.js-20%2B-339933" alt="Node.js 20+" />
  <img src="https://img.shields.io/badge/AI_Persona-Gemini-4285F4" alt="AI Persona Gemini" />
</p>

<p align="center">
  <strong>Latest Release:</strong> <code>v3.40.7</code>
</p>

A community Discord bot focused on voice playback, permission-gated moderation, leveling, interactive events, and bilingual (Indonesian / English) context-aware replies.

## Capabilities

- **Voice, Music & Neural TTS** — Native **`@discordjs/opus` 128kbps single-pass Raw 48kHz PCM** audio engine (opt-in **Lavalink v4.2+** via `LAVALINK_ENABLED=true`), multi-platform playback (**Spotify**, **Apple Music**, **YT Music**, **SoundCloud**, **JOOX**, **Deezer**, **YouTube**), up to **200** playlist tracks, **Neural TTS** (`/speak` / `n!tts` / `n!speak`, **TikTok Neural TTS** default Indonesian male + Google TTS HTTP fallback, auto-binds to the active VC built-in text chat & queues TTS while music plays), separate paginated **Lyrics** card, live **Player + Queue** card with numbered **Recently Played** history & **Queue Finished** card, `+ Add Song` modal, queue controls, opt-in **Autoplay**, optional `#music-request` channel, 25-result paginated search picker, and 3-minute idle stay confirmation.
- **Moderation, Server Logger & Mod Cases** — **`6` grouped categories (`37` subcommands: `member`, `warn`, `channel` incl. confirmed `nuke`, `voice`, `xp` incl. boosts & daily-reset, `server`)**, `ChannelType.GuildAnnouncement` support across text-channel options, member `/report` system with staff Acknowledge/Dismiss buttons, opt-in auto-mod filters (invites, mentions, anti-spam flood, blocked words), honeypot trap, and multi-channel **Server Logger** (`/logs` / `n!logs`: `status`, `set`, `clear`, `toggle` incl. opt-in `voice_media`, `ignore`/`unignore`, `test`, persistent **Mod Cases** `case`/`cases`/`reason`, batched `message_cache`, delta-tracked Audit Log attribution, plus guild/thread/emoji events).
- **Staff Natural-Language Core Engine** — `@Bot perintah` / `@Bot tolong` executes **60+ actions** via deterministic local parser + guarded optional Gemini planner (smart entity resolution for self/replied/fuzzy names, multi-user & chained multi-step plans, full `category_clone` & `voice_mute_all` with 30s confirmations, plus all 9 mini-games, fun, snipe, and server/user info).
- **Leveling & Community** — **3-tier anti-spam chat XP** (`10–15` / `25–40` / `30–55`), opt-in voice XP, **Weekend 2x XP**, **Event XP Boosts** (`1.5x–5x`), **GG Rewards**, leaderboards, **10-day ascending daily streaks** (`+150`–`+750 XP`), **Maki-style PNG level-up cards** (`/modules levelup-channel`), role rewards, **Indonesian Holiday Auto-Greetings** (`/modules holidays` bilingual ID+EN cards, opt-in `@everyone`, auto-react, auto-crosspost, `/modules holidays-upcoming` & `holidays-preview`, plus zero-API-cost live holiday countdowns), `/social` (**Reputation**, **Marriage**, **Badges**), anonymous `/confess`, daily **QOTD**, **Member Anniversaries**, starboard, self-assignable roles, multi join auto-roles, role persist, suggestions, birthdays, weekly recaps, and server tags.
- **Events & Utilities** — Polls, restart-safe giveaways, personal reminders, keyword DM highlights, deleted/edited snipe, **9 interactive mini-games** (Trivia `110+` bank, True/False `50+`, Word Scramble `120+`, Hangman, Number Guess, WYR `60+`, Tic-Tac-Toe, Connect 4, Minesweeper) with persistent win streaks & leaderboards, opt-in **Word Chain**, AFK status, welcome/goodbye cards, verification, tickets, and temporary voice channels.
- **Bilingual Persona** — Hybrid **Gemini AI persona** (`gemini-3.5-flash-lite`, hardened **`x-goog-api-key`** header auth, **`containsUnsafeForApi()`** pre-filter, daily guild cap `200/day`, optional `/chatter ai-toggle` & `/chatter ai-channel`) with a **per-guild serial AI queue** (`concurrency: 1`, `2.5s` pacing, `⏳` react, `onlyIfIdle` ambient fallback), switchable **`/chatter mode`** (`tongkrongan` / `santai` / `campur`), **zero-API-cost gender privacy guard**, and loanword-aware fallback to the 2020–2026 ID/EN context-index (stays silent on unmatched text).
- **Dual Interface** — Native Discord Components V2 cards, Koya-style `/help` with dual dropdowns, clickable slash pills & pagination, plus a customizable per-server text prefix (`n!` by default).

## Documentation

- [**COMMANDS.md**](./COMMANDS.md) — Complete slash & prefix command reference
- [**docs/PRD.md**](./docs/PRD.md) — Product requirements & module scope
- [**docs/Architecture.md**](./docs/Architecture.md) — Runtime topology, schema & schedulers
- [**docs/Design.md**](./docs/Design.md) — Design tokens & mobile-first UI rules
- [**docs/Rules.md**](./docs/Rules.md) — Engineering invariants & release sync policy
- [**docs/Progress.md**](./docs/Progress.md) — Release history & changelog

## Stack

- **Runtime:** Node.js 20+
- **Framework:** `discord.js` v14 (Components V2)
- **Audio:** `@discordjs/voice` v0.19 (DAVE E2EE)
- **AI Persona:** Gemini API (`gemini-3.5-flash-lite`, optional)
- **Storage:** PostgreSQL

## License

MIT © [bimbap](https://github.com/bimbap)
