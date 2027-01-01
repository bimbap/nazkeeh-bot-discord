# Architecture — Nazkeeh Guard

## Runtime Topology

```text
Discord Gateway (WSS) + Voice (UDP / DAVE E2EE)
                   │
                   ▼
   PM2 Process: discord-bot (cap 256M)
   Node.js 20+ (tested on Node 24 LTS)
   ├── src/index.js           Boot (ipv4first + autoSelectFamily off), .env override, schema check, loaders
   ├── src/events/*           27 Discord Gateway handlers
   ├── src/commands/*         30 slash command modules
   ├── src/prefix/router.js   Customizable text prefix router (default: n!)
   ├── src/music/manager.js   yt-dlp search picker + SoundCloud fallback + ffmpeg OggOpus
   ├── src/social/*           Serial aiQueue, hardened Gemini AI persona, bilingual ID/EN context index + legacy archive, 30s guild cache
   ├── src/features/*         Audit logger, message cache, staff command engine, auto-mod, highlights, snipe, games, scheduler
   ├── src/ui/*               Components V2 builders & theme tokens
   └── src/db/*               pg.Pool (max: 3, SSL-safe) + repository + xpRepository + logsRepository
                   │
                   ▼
   PostgreSQL 17 (isolated schema: discord_bot.*)
   31 tables — zero collision with public.* sibling services
```

## Isolated Database Schema (`discord_bot.*`)

| Group | Tables |
|---|---|
| **Core & Config** | `guild_settings`, `warnings`, `custom_replies`, `afk_users`, `temp_voice_channels` |
| **Leveling & Roles** | `user_levels` *(incl. weekly & voice XP)*, `level_roles`, `xp_ignored_channels`, `self_roles`, `autoroles`, `pending_autoroles`, `persisted_roles` |
| **Community & Events** | `polls`, `giveaways`, `reminders`, `tags`, `starboard_entries`, `tickets`, `suggestions`, `counting_state`, `wordchain_state`, `birthdays`, `confessions`, `reputations`, `marriages`, `game_stats` |
| **Automation, Logs & Mod** | `highlights`, `temp_bans`, `auto_messages`, `mod_cases`, `message_cache` |

## Background Schedulers (`src/features/scheduler.js`)

A single `30s` polling mutex drives delayed auto-roles (`pending_autoroles`), tempban auto-unbans (`temp_bans`), repeating messages (`auto_messages`), daily WIB birthday wishes (`birthdays`), daily `09:00 WIB` QOTD (`src/features/qotd.js`), daily `09:00 WIB` server anniversaries, **`processHolidays()`** (`HOLIDAY_POST_WINDOW_HOURS = 6`, bilingual V2 cards, auto-react, opt-in `@everyone` via V2 `textBlock`, `GuildAnnouncement` auto-`crosspost()`, `guild.channels.fetch()` fallback), **`expireStaleXpBoosts()`**, and weekly recaps (`guild_settings.weekly_*`). A separate `5m` timer awards opt-in Voice XP (`+30 XP / 5m`) in active non-AFK voice channels with `>= 2` humans.

## Connection Pool & TLS

`src/db/pool.js` enforces `max: 3` connections so the bot never starves sibling services on managed PostgreSQL (25 max connections). Discrete `host`/`port`/`database`/`user`/`password` fields are preferred and `sslmode` is stripped from `connectionString` when using `ssl: { rejectUnauthorized: false }` for self-signed managed TLS certificates.

## Voice Audio Pipeline

- **Stack:** Native **`@discordjs/opus` 128kbps single-pass Raw 48kHz PCM** default (`@discordjs/voice` `0.19.2`, `@snazzah/davey` DAVE E2EE, `libsodium-wrappers`, `opusscript@0.0.8` fallback, system `ffmpeg` / `ffmpeg-static`). Opt-in **Lavalink v4.2+** (`LAVALINK_ENABLED=true`) via `shoukaku@4.3.0` (`src/music/lavalink.js`).
- **Resolution:** `src/music/platforms.js` resolves **Spotify**, **Apple Music**, **Deezer**, and **JOOX** URLs into lazy tracks (up to 200 per playlist/album; up to 100 on Spotify public embed without OAuth), and `src/music/manager.js` handles explicit **YouTube / YT Music / SoundCloud** playlist URLs via `fetchPlaylistTracks()`. Lazy stream lookup uses `scoreTrackCandidate()` (artist/title + duration closeness + variant penalties) to rank up to 3 verified stream URLs and retries alternates before matched SoundCloud fallback. Lavalink plays resolved tracks directly when online; on datacenter YouTube blocks (`TrackExceptionEvent`), `recoverLavalinkTrack()` runs **3-tier recovery**: (1) `yt-dlp -g` direct HTTP stream played inside Lavalink → (2) SoundCloud lookup inside Lavalink → (3) seamless switch to the local single-pass Raw PCM engine.
- **Neural TTS:** `src/features/tts.js` synthesizes speech via live HTTP **TikTok Neural TTS** (default Indonesian male pitch-shifted `id-male`, 8 EN/ID/JA/KO voices) with Google `translate_tts` HTTP fallback, streamed single-pass via `StreamType.Raw`. Temporary single-channel auto-TTS auto-binds to the active VC built-in text chat (unless unbound via `/speak unbind`), queues speech while music plays (`hasPendingTts` / `flushPendingTts` after queue end), and clears automatically on disconnect.
- **Module Layout (v3.26.0):**
  - `src/music/`: `manager.js` (queue state & lifecycle), `search.js` (yt-dlp/Deezer/Apple lookup, scoring, playlist parsing), `stream.js` (process-group spawning, Raw PCM pipeline, calibrated volume), `platforms.js` (Spotify/Apple/Deezer/JOOX URL resolvers), `lavalink.js` (opt-in Lavalink client).
  - `src/interactions/`: `music.js` (player buttons/selects/modals & lyrics), `games.js` (all 9 mini-games buttons/modals).
  - `src/features/levelUpCard.js`: zero-dependency `360×124` transparent PNG level-up card renderer (`node:zlib` + bundled `assets/fonts/Outfit-ExtraBold.ttf` via `ffmpeg drawtext` w/ SDF fallback, role-colored / varied Maki palette ring).
  - `src/features/leveling.js` + `src/db/xpRepository.js`: unified tiered chat XP (`calculateChatXp`), active boost multiplier stacking (`getActiveXpBoost` / `getEffectiveXpMultiplier`), auto role grant/revoke (`syncMemberLevelRoles`), unique rotating `<@id>` tag captions (`sendLevelUpAnnouncement`), and single-source-of-truth mod services (`executeModXpChange`, `executeXpBoostChange`, `executeDailyReset`). Daily scheduled `xp_boost` expiry cleanup runs inside `scheduler.js` (`expireStaleXpBoosts`).
  - `src/features/channelNuke.js`: safe channel nuke with 30s confirm, protected-channel guards (Rules/Updates/System), exact clone, and automatic config reset via `clearGuildChannelReferences()` (also wired on manual `Events.ChannelDelete`).
  - `src/features/holidays.js`: Indonesian national & religious holiday scheduler data (fixed holidays, `computeGregorianEaster()` for Good Friday/Easter/Ascension, and 2027–2029 SKB/astronomical movable holidays), bilingual ID+EN Components V2 cards with auto-react emojis and opt-in V2 `textBlock('@everyone')`, plus zero-API-cost `resolveHolidayChat()` / `getHolidayChatReply()` (live `<t:UNIX:R>` countdowns and recent `0–2d` greeting matching).
  - `src/features/staff/`: `parser.js` (deterministic ID/EN parser, multi-step `parseStaffPlanLocal()`, fuzzy/typo entity resolution, AI guardrails), `executors.js` (thin plan/confirm orchestrator), `handlers/{shared,channelRole,moderation,community}.js` (modular domain handlers).
  - `src/features/auditLog.js` + `src/features/messageCache.js` + `src/db/logsRepository.js`: batched `2s` LRU+Postgres message cache (`message_cache`, 7d prune) covering humans, webhooks, external bots, and self Components V2 cards; classic embed (`author`/`title`/`description`/`fields`/`footer`/`image`) & V2 text extraction with internal self-delete suppression (`markInternalBotDelete`); delta-tracked Audit Log attribution (`entry.id + extra.count`), `timeout`/`untimeout` case deduplication, opt-in `log_voice_media_enabled`, and persistent `mod_cases` (`case`/`cases`/`reason`).
- **Stream Generation Guard:** `src/music/manager.js` guards every `yt-dlp`/`ffmpeg` child listener with `streamGen` and serializes `playNext()` with an `advancing` mutex + `stateChange` idle detection so stale stream failures from an earlier track can never trigger fallback playback over the current track.
- **Streaming (Local Primary):** Single-pass **Raw 48kHz stereo 16-bit PCM** (`-af highpass=f=20,volume=-6dB -ar 48000 -ac 2 -f s16le`) fed to `StreamType.Raw` with `inlineVolume: true` and `setVolumeLogarithmic()` — eliminates double Opus re-encoding. Never attach `ffmpeg.stdout.on('data', ...)` as it switches the stream to flowing mode before `@discordjs/voice` attaches.
- **Lyrics:** `src/features/lyrics.js` fetches lyrics via **4-tier multi-source resolution** (**YouTube Music Innertube** direct `videoId` → **LRCLIB** multi-candidate → **YTM search** → **NetEase CloudSearch** → **`lyrics.ovh`**) into a separate paginated ephemeral Components V2 card with optional Gemini Indonesian translation.
- **Dynamic Player:** `6s` `.unref()` progress bar ticker while `Playing` (tolerates `Buffering`, deduplicates unchanged seconds, cleans up deleted `10008` cards) plus native Discord `Ends <t:...:R>` countdown, opt-in related-track **Autoplay** (`findRelatedTrack` avoiding the last 50 played URLs), and optional dedicated `#music-request` channel (`music_channel_id` / `music_channel_message_id` in `guild_settings`). Uses `youtube:lang=ms` to avoid `yt-dlp`'s `lang=id` dotted-duration parsing bug while keeping original ID/EN/JP titles.
- **Health Endpoint:** `src/utils/healthServer.js` binds strictly to `127.0.0.1:3890` (`HEALTH_ENABLED`, `HEALTH_HOST`, `HEALTH_PORT`) and serves `GET /health` with Discord Gateway readiness, WS ping, PostgreSQL status/latency, uptime, RSS/Heap RAM, guilds, members, and active voice count (`200` healthy / `503` degraded).
- **Reactions:** Voice state events emit playful Indonesian messages on kick, server mute, unmute, and channel move while playing music.

## Caching & Persona

- `src/social/cache.js` caches `guild_settings` and `custom_replies` per guild for `30s` and exposes `invalidateChatterCache(guildId)`.
- `src/social/aiChatter.js` provides an optional **Hybrid Gemini AI Persona** (`gemini-3.5-flash-lite` via native `fetch` with **`x-goog-api-key`** header — never `?key=`, auto-retry `gemini-flash-lite-latest` on 404) reading up to `MAX_CONTEXT_MESSAGES = 8` recent channel messages + direct reply context, with **`containsUnsafeForApi()`** pre-filter, `AI_GUILD_DAILY_LIMIT = 200`, `sanitizeAiOutput()` anti-mass-ping guard, `markModeSwitched(guildId)` context isolation, tuned temperatures (`santai: 0.50`, `campur: 0.58`, `tongkrongan: 0.65`), optional **`/chatter ai-channel`** (`ai_chatter_channel_id`), zero-API-cost **`isGenderQuestion()`** privacy guard, and automatic fallback to rule-based matching. Controlled per server via `/chatter ai-toggle` (`ai_chatter_enabled`) and `/chatter mode` (`chatter_mode`: `tongkrongan` / `santai` / `campur`).
- `src/social/aiQueue.js` serializes Gemini requests per guild via a FIFO queue (`concurrency: 1`, `2.5s` pacing gap, max `3` pending, max `1/user`, `15s` TTL, awaited `⏳` reaction cleanup on queued mentions, `onlyIfIdle: true` for ambient greetings so casual greetings fall back instantaneously when busy).
- `src/social/contextIndex.js` holds the active tongkrongan-style 2020–2026 bilingual (ID/EN) slang/profanity intent dictionary (incl. `dare_challenge`, `disappointed`, `short_ping`, and `AMBIGUOUS_LOANWORDS` weighting so bare loanwords like `"game"` default to Indonesian) with per-channel anti-repeat memory and strict silence on unmatched input; `src/social/archive/contextIndex.v3.15.legacy.js` keeps the classic `santai` snapshot.
- `isBotAddressed()` in `src/events/messageCreate.js` triggers on both `@mention` and direct replies to bot messages (even with reply ping `@OFF`). Multi-word ambient greetings (`1–5` words, `<= 45` chars) also route through the active AI persona & mode fallback with `12s` per-user and `5s` per-channel burst cooldowns.
