# Architecture — Nazkeeh Guard

## Runtime Topology

```text
Discord Gateway (WSS) + Voice (UDP / DAVE E2EE)
                   │
                   ▼
   PM2 Process: discord-bot (cap 256M)
   Node.js 20+ (tested on Node 24 LTS)
   ├── src/index.js           Boot, schema check, event/command loader
   ├── src/events/*           11 Discord Gateway handlers
   ├── src/commands/*         25 slash command modules
   ├── src/prefix/router.js   Customizable text prefix router (default: n!)
   ├── src/music/manager.js   yt-dlp search picker + SoundCloud fallback + ffmpeg OggOpus
   ├── src/social/*           Bilingual ID/EN context index + 30s guild cache
   ├── src/features/*         Auto-mod, highlights, snipe, games, scheduler, reminders, starboard, polls, giveaways
   ├── src/ui/*               Components V2 builders & theme tokens
   └── src/db/*               pg.Pool (max: 3, SSL-safe) + repository
                   │
                   ▼
   PostgreSQL 17 (isolated schema: discord_bot.*)
   24 tables — zero collision with public.* sibling services
```

## Isolated Database Schema (`discord_bot.*`)

| Group | Tables |
|---|---|
| **Core & Config** | `guild_settings`, `warnings`, `custom_replies`, `afk_users`, `temp_voice_channels` |
| **Leveling & Roles** | `user_levels` *(incl. weekly & voice XP)*, `level_roles`, `xp_ignored_channels`, `self_roles`, `autoroles`, `pending_autoroles`, `persisted_roles` |
| **Community & Events** | `polls`, `giveaways`, `reminders`, `tags`, `starboard_entries`, `tickets`, `suggestions`, `counting_state`, `birthdays` |
| **Automation & Mod** | `highlights`, `temp_bans`, `auto_messages` |

## Background Schedulers (`src/features/scheduler.js`)

A single `30s` polling mutex drives delayed auto-roles (`pending_autoroles`), tempban auto-unbans (`temp_bans`), repeating messages (`auto_messages`), daily WIB birthday wishes (`birthdays`), and weekly recaps (`guild_settings.weekly_*`). A separate `5m` timer awards opt-in Voice XP (`+10 XP / 5m`) in active non-AFK voice channels with `>= 2` humans.

## Connection Pool & TLS

`src/db/pool.js` enforces `max: 3` connections so the bot never starves sibling services on managed PostgreSQL (25 max connections). Discrete `host`/`port`/`database`/`user`/`password` fields are preferred and `sslmode` is stripped from `connectionString` when using `ssl: { rejectUnauthorized: false }` for self-signed managed TLS certificates.

## Voice Audio Pipeline

- **Stack:** `@discordjs/voice` `0.19.2`, `@snazzah/davey` (DAVE E2EE), `libsodium-wrappers`, `opusscript@0.0.8`, system `ffmpeg` (with `ffmpeg-static` fallback).
- **Resolution:** `yt-dlp` (`--js-runtimes node`, multi-client extractor) with automatic **SoundCloud fallback** when YouTube blocks/throttles a stream.
- **Streaming:** `StreamType.OggOpus` with `inlineVolume: true` for live `/music volume` (`1–150%`). Never attach `ffmpeg.stdout.on('data', ...)` as it switches the stream to flowing mode before `@discordjs/voice` attaches.
- **Dynamic Player:** `6s` `.unref()` progress bar ticker while `Playing` (tolerates `Buffering`, deduplicates unchanged seconds, cleans up deleted `10008` cards) plus native Discord `Ends <t:...:R>` countdown, opt-in related-track **Autoplay** (`findRelatedTrack` avoiding the last 50 played URLs), and optional dedicated `#music-request` channel (`music_channel_id` / `music_channel_message_id` in `guild_settings`). Uses `youtube:lang=ms` to avoid `yt-dlp`'s `lang=id` dotted-duration parsing bug while keeping original ID/EN/JP titles.
- **Reactions:** Voice state events emit playful Indonesian messages on kick, server mute, unmute, and channel move while playing music.

## Caching & Persona

- `src/social/cache.js` caches `guild_settings` and `custom_replies` per guild for `30s` and exposes `invalidateChatterCache(guildId)`.
- `src/social/contextIndex.js` scores messages across 22 weighted bilingual (ID/EN) intents plus `short_ping` (0–2 short word mentions) with per-channel anti-repeat memory.
- Ambient greetings apply `12s` per-user and `5s` per-channel burst cooldowns.
