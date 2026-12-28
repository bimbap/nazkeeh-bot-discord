<p align="center">
  <img src="./public/assets/nazkeeh-banner-cozy-animated-680x240.gif" width="680" alt="Nazkeeh Guard" />
</p>

# Nazkeeh Guard

A community Discord bot focused on voice playback, permission-gated moderation, leveling, interactive events, and bilingual (Indonesian / English) conversational replies.

## Capabilities

- **Voice & Music** — Queue management, pause/resume, skip, shuffle, loop modes, live volume control (`1–150%`), and fallback source resolution.
- **Moderation & Channel Controls** — Warning logs, purge, timeout/untimeout, kick, ban/unban, slowmode, lock/unlock, role/nickname management, announcements, and multi-channel broadcasts.
- **Leveling & Rewards** — Message XP with anti-spam cooldowns, leaderboards, daily streaks, and automated role rewards.
- **Events & Utilities** — Interactive button polls, restart-safe giveaways, AFK status, temporary voice channels, self-assignable role panels, and server/member inspection.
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
