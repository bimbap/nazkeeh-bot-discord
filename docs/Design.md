# Design System — Nazkeeh Guard

## Aesthetic Direction

Clean, minimalist Discord bot UI built with native **Components V2** (`ContainerBuilder`, `SeparatorBuilder`, `SectionBuilder`, `ThumbnailBuilder`, `MediaGalleryBuilder`). Styled after mature production bots: crisp typography, zero ASCII dividers, zero emoji spam, zero marketing filler.

## Color Tokens (`src/ui/theme.js`)

| Token | Hex | Usage |
|---|---|---|
| `COLORS.BRAND` | `#5865F2` | Default cards (`/bot`, `/server`, `/user`, `/help`, `/poll`) |
| `COLORS.SUCCESS` | `#57F287` | Healthy status, unlocked channels, timeout removed, unban |
| `COLORS.WARNING` | `#FEE75C` | Timeouts, kicks, warnings list, meme/alert states |
| `COLORS.DANGER` | `#ED4245` | Bans, issued warnings, locked channels, permission denials |
| `COLORS.MUSIC` | `#1DB954` | Active playback (`Now Playing`) |
| `COLORS.GOLD` | `#F5A623` | Leveling, daily rewards, leaderboard, giveaways, Connect 4 |
| `COLORS.PURPLE` | `#9B59B6` | Trivia quiz cards |
| `COLORS.CYAN` | `#00B8D9` | Fact or Myth & Number Guess cards |
| `COLORS.ORANGE` | `#FF7A00` | Hangman & Word Scramble cards |
| `COLORS.PINK` | `#EB459E` | Would You Rather poll cards |
| `COLORS.SLATE` | `#4F545C` | Minesweeper & draw states |
| `COLORS.NEUTRAL` | `#2B2D31` | Inactive/ended states |

## Typography & Layout Rules

- **Headings:** Plain `## Title` (no leading decorative emojis inside `##` headers).
- **Status indicators:** Use colon + inline code badges (`` **Label:** `ON` `` / `` `OFF` `` / `` `ONLINE` `` / `` `OFFLINE` ``). Reserve `●` exclusively for the music playback progress cursor (`━━━●──────`).
- **Key-value formatting:** Compact labels and monospace values (`**Ping** \`42ms\` · **DB** \`18ms\``).
- **Footers:** Muted Discord subtext via `-#` (automatically formatted by `buildContainer()`).
- **Anti-Slop Copy:** Direct, functional copy only. Avoid vague marketing taglines or exclamation spam in command UI.

## Mobile-First (`360px`) Responsiveness

- Default progress bar width is **10 blocks** (`buildProgressBar(cur, total, 10)`) so XP and poll bars do not wrap mid-bar on small phones.
- Button labels stay compact (`Pause`, `Skip`, conditional `Shuffle` when `>2` queued, `Stop`, `+ Add Song`) to fit cleanly on a single row, paired with `Audio controls` and `Manage queue` dropdowns.
- Music quick-select volume presets are `15%`, `25%`, `50%`, and `100%`.
- `/help` uses Koya-style dual dropdowns (category + command), clickable `</cmd:id>` pills, a `Slash`/`Text` toggle, and `Prev` · `X/Y` · `Next` pagination (`8` items/page).
- Select menu placeholders remain short (`Inspect details`, `Browse category`, `Audio controls`, `View`).

## Branding Assets (`public/assets/`)

- `nazkeeh-avatar-blink.gif` — `512×512`, `125` frames, `200ms` constant (`25.0s` calm blink loop), used for Bot Icon on Discord.
- `nazkeeh-avatar-readme.gif` — `256×256`, `125` frames, `30ms` constant (`3.75s` natural blink loop), lightweight copy used for `README.md`.
- `nazkeeh-banner-cozy-animated-680x240.gif` — Latte wall animated cozy desk banner, used for Bot Banner and README header.
- `nazkeeh-banner-cozy-680x240.png` — Static latte wall banner fallback.
