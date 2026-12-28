# Engineering Rules — Nazkeeh Guard

## Components V2 Invariants

- Whenever `MessageFlags.IsComponentsV2` (`V2_FLAG` / `EPHEMERAL_V2`) is set, **never** include `content` or `embeds` in the same payload.
- Always use `flags: MessageFlags.Ephemeral` (`EPHEMERAL`) instead of deprecated `ephemeral: true`.
- Never use ASCII dash dividers (`─────`); always use native `SeparatorBuilder` via `buildContainer()`.

## Permission & Visibility Rules

- Staff slash commands (`/mod`, `/automod`, `/autorole`, `/automessage`, `/modules`, `/setup`, `/chatter`, `/giveaway`) MUST declare `.setDefaultMemberPermissions(...)` AND verify permissions again at runtime inside `execute()`.
- Global `allowedMentions: { parse: ['users'], repliedUser: false }` is set on the Discord client, and user-generated outputs explicitly enforce `allowedMentions: { parse: [] }`.
- `/help` filters visible categories dynamically by caller permissions.
- `user_inspect` dropdown hides the `Warnings` option unless the viewer is the target user or holds `ModerateMembers`.
- Music buttons and quick-select controls verify that the caller is in the bot's active voice channel (or holds `ModerateMembers` / `MoveMembers`).
- Prefix commands verify permissions strictly at runtime before executing any mutating action.

## Voice & Reliability Rules

- Never attach `ffmpeg.stdout.on('data', ...)` — breaks `@discordjs/voice` `OggOpus` pipe consumption.
- Always wait for `VoiceConnectionStatus.Ready` before playing audio.
- Defer replies (`deferReply()`) before slow PostgreSQL queries, full guild member fetches, or multi-channel broadcasts to avoid Discord's 3-second interaction timeout.

## Repository Confidentiality

- Never commit `.env`, tokens, cookies, private keys, production hostnames/guild IDs, or internal deployment scripts.
- Never display repository URLs inside Discord commands (`/bot`, `/help`, etc.).
- Keep `README.md` concise and product-focused; keep command tables in `COMMANDS.md` and architecture/design specs in `docs/`.

## Release & Version Sync Rule

Whenever the bot version is bumped, update **all four** in the same commit:
1. `package.json` (`"version"`)
2. `README.md` (version badge and `**Latest Release:**` line)
3. `src/commands/bot.js` (Changelog view)
4. `docs/Progress.md` (Completed Releases table)

Whenever commands or options change, also sync `src/commands/help.js` (`CATEGORIES` + `TEXT_COMMANDS`) and `COMMANDS.md`.
