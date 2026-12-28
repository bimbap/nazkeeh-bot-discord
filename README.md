<p align="center">
  <img src="./public/assets/nazkeeh-banner-cozy-animated-680x240.gif" width="680" alt="Nazkeeh Guard" />
</p>

# Nazkeeh Guard

A community Discord bot focused on voice playback, permission-gated moderation, leveling, interactive events, and bilingual (Indonesian / English) conversational replies.

## Capabilities

- **Voice & Music** — Queue management, pause/resume, skip, shuffle, loop modes, live volume control (`1–150%`), and fallback source resolution.
- **Moderation & Auto-Mod** — Warning logs, purge, softban, timeout/untimeout, kick, ban/unban, active moderation list, slowmode, lock/unlock, auto-mod filters (invites, mentions, words), announcements, and broadcasts.
- **Leveling & Community** — Message XP, leaderboards, daily streaks, role rewards, starboard, self-assignable roles, and server tags.
- **Events & Utilities** — Polls, restart-safe giveaways, personal reminders, AFK status, welcome/goodbye cards, 1-click verification, private support tickets, and temporary voice channels.
- **Bilingual Persona** — Weighted Indonesian & English context-index responses for mentions, greetings, and custom keyword triggers.
- **Dual Interface** — Native Discord Components V2 cards with mobile-friendly layouts, slash commands (`/`), and a customizable per-server text prefix (`n!` by default).

## Commands

Full command reference is maintained separately in [**COMMANDS.md**](./COMMANDS.md).

## Stack

- **Runtime:** Node.js 20+
- **Framework:** `discord.js` v14 (Components V2)
- **Audio:** `@discordjs/voice` v0.19 (DAVE E2EE)
- **Storage:** PostgreSQL

## License

MIT © [bimbap](https://github.com/bimbap)
