'use strict';

const {
  ActionRowBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const { version: BOT_VERSION } = require('../../package.json');
const { checkHealth } = require('../db/pool');
const { getQueue } = require('../music/manager');
const { getTtsSession } = require('../features/tts');
const { getCachedGuildSettings } = require('../social/cache');
const { formatDuration } = require('../utils/format');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

function formatUptime(sec) {
  const s = Math.floor(sec);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

function buildBotMenu(active = 'about') {
  const select = new StringSelectMenuBuilder()
    .setCustomId('bot_inspect')
    .setPlaceholder('View')
    .addOptions([
      { label: 'About', value: 'about', default: active === 'about' },
      { label: 'Stats', value: 'stats', default: active === 'stats' },
      { label: 'Features', value: 'features', default: active === 'features' },
      { label: 'Changelog', value: 'changelog', default: active === 'changelog' },
    ]);

  return new ActionRowBuilder().addComponents(select);
}

async function buildBotContainer(client, guild, view = 'about') {
  const avatarUrl = client.user?.displayAvatarURL({ size: 512 });
  const botName = client.user?.username || 'Nazkeeh Guard';

  if (view === 'stats') {
    const start = Date.now();
    const dbOk = await checkHealth().catch(() => false);
    const dbLatency = Date.now() - start;
    const mem = process.memoryUsage();
    const rssMb = (mem.rss / 1024 / 1024).toFixed(1);
    const heapMb = (mem.heapUsed / 1024 / 1024).toFixed(1);
    const totalMembers = client.guilds.cache.reduce((acc, g) => acc + g.memberCount, 0);
    const queue = guild ? getQueue(guild.id) : null;
    const ttsSession = guild ? getTtsSession(guild.id) : null;
    const voiceState = queue?.current
      ? `Playing **${queue.current.title}** (\`${formatDuration(queue.current.durationSec)}\`)`
      : ttsSession?.active
        ? 'TTS Active'
        : queue?.voiceChannelId
          ? 'Connected (Idle)'
          : 'Idle';

    return buildContainer({
      color: dbOk ? COLORS.SUCCESS : COLORS.WARNING,
      header: `## ${botName} — Stats`,
      thumbnailUrl: avatarUrl,
      sections: [
        `**Ping:** \`${client.ws.ping}ms\` · **DB:** ${dbOk ? `\`ONLINE\` (\`${dbLatency}ms\`)` : '`OFFLINE`'}\n**Uptime:** \`${formatUptime(process.uptime())}\``,
        `**Memory** \`${rssMb} MB\` RSS · \`${heapMb} MB\` Heap\n**Guilds** \`${client.guilds.cache.size}\` · **Members** \`${totalMembers.toLocaleString()}\``,
        `**Voice** ${voiceState}\n**Node.js** \`${process.version}\``,
      ],
      footer: `v${BOT_VERSION}`,
    });
  }

  if (view === 'features') {
    return buildContainer({
      color: COLORS.BRAND,
      header: `## ${botName} — Features`,
      thumbnailUrl: avatarUrl,
      sections: [
        '**Voice, Music & TTS**\nNative 128kbps Opus audio, Spotify/Apple/YT Music/SoundCloud/Deezer/JOOX (up to 200-track playlists), paginated Lyrics (Romaji/ID), and auto-VC Neural TTS (`/speak`).',
        '**Games & Social**\n9 interactive mini-games (`110+` Trivia, True/False, Scramble, Hangman, WYR, Connect 4, etc.) with win streaks & leaderboards, `/social` (rep, marry, badges), Word Chain, and daily QOTD.',
        '**Moderation & Community**\n24 `/mod` actions, opt-in `/automod` (invites, mentions, anti-spam, words), `/report`, anonymous `/confess`, leveling + Weekend 2x XP, polls, giveaways, reminders, and tickets.',
        '**Hybrid AI Persona**\nOptional Gemini AI persona with switchable `/chatter mode` (`tongkrongan` / `santai` / `campur`) and bilingual 2020–2026 ID/EN context-index fallback.',
      ],
      footer: `v${BOT_VERSION} · Run /help for commands`,
    });
  }

  if (view === 'changelog') {
    return buildContainer({
      color: COLORS.GOLD,
      header: `## ${botName} — Changelog`,
      thumbnailUrl: avatarUrl,
      sections: [
        '**v3.26.0** **Modular Architecture Refactor:** Split monolith files into clean domain modules (`src/music/{search,stream}.js`, `src/interactions/{games,music}.js`, `src/prefix/{games,music}.js`) with 100% API compatibility and updated `.env.example` (`LAVALINK_ENABLED=false`).',
        '**v3.25.6** **Profile Presence & Docs Sync:** Switched live presence rotation to `Playing` / `Listening` / `Watching` cards (visible inside Discord profile activity box), updated `/bot features` & `/bot stats` voice status, and synced all active aliases across `/help` and `COMMANDS.md`.',
        '**v3.25.5** **QA Patch:** Fixed P0 `ReferenceError` on `n!tts unbind` (missing import), stopped back-to-back idle TTS messages from cutting off mid-sentence, enforced same-VC guard on all `/music` slash controls + `/music stop` now uses `leaveVoice()`, preserved `Paused` state on Shuffle button, and aligned remaining volume fallbacks to `50%`.',
        '**v3.25.4** **Audio Pipeline Hardening & Trace Logs:** Disabled `yt-dlp` mid-pipe retries (`--retries 0 --no-continue`), switched to **process-group kills** (cleans child `node` runtimes), enforced `NoSubscriberBehavior.Stop` + listener/subscription teardown on music & TTS players, and added full `[music]` lifecycle trace logs (`start`, `ytdlp close`, `player stateChange`, `enqueue`, `destroyQueue`).',
      ],
      footer: `v${BOT_VERSION}`,
    });
  }

  const settings = guild ? await getCachedGuildSettings(guild.id).catch(() => null) : null;
  const activePrefix = settings?.command_prefix || 'n!';

  return buildContainer({
    color: COLORS.BRAND,
    header: `## ${botName}`,
    thumbnailUrl: avatarUrl,
    sections: [
      `**Version** \`v${BOT_VERSION}\` · **Commands** \`${client.commands.size}\`\n**Prefix** \`${activePrefix}\``,
      `**Runtime** Node.js \`${process.version}\`\n**Library** \`discord.js\` v14 · \`@discordjs/voice\` v0.19\n**Storage** PostgreSQL`,
    ],
    footer: `v${BOT_VERSION} · /help or ${activePrefix}help`,
  });
}

module.exports = {
  buildBotMenu,
  buildBotContainer,
  data: new SlashCommandBuilder()
    .setName('bot')
    .setDescription('Bot overview, stats, features, and changelog.')
    .addStringOption((opt) =>
      opt
        .setName('menu')
        .setDescription('Section to view')
        .setRequired(true)
        .addChoices(
          { name: 'About', value: 'about' },
          { name: 'Stats', value: 'stats' },
          { name: 'Features', value: 'features' },
          { name: 'Changelog', value: 'changelog' }
        )
    ),

  async execute(interaction) {
    const view = interaction.options.getString('menu', true);
    if (view === 'stats') {
      await interaction.deferReply();
      const container = await buildBotContainer(interaction.client, interaction.guild, view);
      await interaction.editReply(v2Payload({ container, actionRows: [buildBotMenu(view)] }));
      return;
    }

    const container = await buildBotContainer(interaction.client, interaction.guild, view);
    await interaction.reply(v2Payload({ container, actionRows: [buildBotMenu(view)] }));
  },
};
