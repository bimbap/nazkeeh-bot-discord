# Product Requirements — Nazkeeh Guard

## Overview

**Nazkeeh Guard** is a modular community Discord bot built for **Nazkeeh Squad**. It combines voice music streaming, moderation tools, leveling/XP progression, interactive events, server automation, and a bilingual (Indonesian / English) context-aware persona inside a single lightweight Node.js service.

## Goals

- Provide a clean, minimalist Discord UI using native **Components V2** containers that render sharply on both desktop and `360px` mobile screens.
- Enforce strict permission gating so regular members only see and invoke features they are authorized to use.
- Support both global slash commands (`/`, unlocking Discord's `Supports Commands </>` badge) and a customizable per-server text prefix (default `n!`).
- Maintain zero disruption to sibling services sharing the host environment via an isolated database schema and low connection pool cap.

## Functional Modules

| Module | Scope | Access |
|---|---|---|
| Info & Profile (`/bot`, `/server`, `/user`, `/myinfo`, `/roles`, `/birthday`, `/social`) | Bot telemetry, server overview, member profiles (incl. rep & partner), self-assignable roles, birthdays, reputation, marriage & badges | Public (`warnings` self/mod only) |
| Music & Voice (`/music`, `/speak`) | Single-pass **native `@discordjs/opus` 128kbps** primary playback (with opt-in **Lavalink v4.2+** fallback), multi-platform sources, 4-tier Lyrics card, live Player + Queue card (`Recently Played`, `Queue Finished` card + `Replay Last`, **Replay/Previous** 30m history, 6s progress bar, `+ Add Song` modal), **Neural TTS** (TikTok Neural TTS + Google TTS fallback, default Indonesian male voice, temporary single-channel bind), volume (`1–150%`), loop | Public (same-VC check) |
| Community (`/level`, `/poll`, `/suggest`, `/report`, `/confess`, `/remind`, `/highlight`, `/tag`, `/snipe`) | Tiered chat XP (`10–15` / `25–40` / `30–55`), opt-in Weekend 2x XP, GG Rewards, timed **Event XP Boosts** (`1.5x–5x`), **10-day ascending daily streak** (`+150`–`+750 XP`), dedicated `/modules levelup-channel` w/ Maki-style PNG level-up card, **Indonesian Holiday Auto-Greetings** (`holidays`, `holidays-upcoming`, `holidays-preview`, bilingual ID+EN cards, opt-in `@everyone`, local countdown), polls, suggestions, member reports, anonymous confessions, reminders (`1m–30d`, cap `15`), keyword DM alerts, tags, deleted/edited snipe | Public (`suggest review` & `confess reveal` require staff) |
| Games & Fun (`/game`, `/fun`) | Connect 4 (`6×7`), Minesweeper (`4×4`), Tic-Tac-Toe (PvP/Bot), Hangman, Trivia, Number Guess (`1–100`), Would You Rather, Word Chain, RPS, 8-Ball, Coin Flip, Color, AFK, Gun meme | Public |
| Help (`/help`) | Koya-style dual dropdowns, clickable `</cmd:id>` pills, `Slash`/`Text` toggle, pagination, live autocomplete | Public (permission-filtered) |
| Moderation & Logger (`/mod`, `/automod`, `/logs`) | **6 Subcommand Groups (`37` subs):** `member`, `warn`, `channel` (incl. confirmed **nuke**), `voice`, **`xp`** (`add`/`remove`/`set`/`reset`/`boost`/`boost-stop`/`daily-reset`), `server` + opt-in auto-mod (`invites`, `mentions`, `spam`, `words`) + multi-channel **Server Logger** (5 categories + fallback, opt-in `voice_media`, batched `message_cache`, persistent **Mod Cases** `case`/`cases`/`reason`, guild/thread/emoji events) | `Moderate Members` / `Manage Server` |
| Staff Natural-Language Engine (`@Bot perintah` / `@Bot tolong`) | Executes `60+` actions via deterministic parser + guarded Gemini fallback (self/replied/fuzzy entity resolution, multi-user & chained multi-step plans, `category_clone` & `voice_mute_all` w/ 30s confirm, all 9 games, fun, snipe, info) | Permission-checked per action |
| Server Config (`/setup`, `/autorole`, `/automessage`, `/modules`, `/chatter`, `/giveaway`) | Prefix, welcome/goodbye, audit log, Temp VC, starboard, verify & ticket panels, multi auto-roles, role persist, scheduled messages, **`/setup` (`18` unified subs)**, **`/modules` (`21` subs incl. `#music-request`, `levelup-channel`, `holidays`, `holidays-upcoming`, `holidays-preview`)**, `ChannelType.GuildText` + `ChannelType.GuildAnnouncement` channel options, hybrid AI persona w/ per-guild serial AI queue, `/chatter ai-channel`, zero-API-cost gender privacy guard, `/chatter mode` (`tongkrongan`/`santai`/`campur`), chatter triggers, giveaways | `Manage Server` |
| Prefix Router (`n!`) | Text command mirrors for general, music, snipe, and staff moderation | Per-command runtime checks |

## Non-Functional Requirements

- **Responsiveness:** Commands executing DB or network fetches defer replies immediately to stay safely under Discord's 3-second interaction deadline.
- **Mobile Layout:** Progress bars default to `10` blocks; card metadata lines stay concise (`<= 44` chars) to avoid jagged wrapping on phones.
- **Memory & DB Footprint:** Single PM2 process capped at `256 MB`, PostgreSQL pool capped at `max: 3`.
- **Confidentiality:** `.env` keys, tokens, cookies, production hostnames, guild IDs, and internal deployment scripts are strictly excluded from the public repository.
