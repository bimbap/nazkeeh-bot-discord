'use strict';

const {
  ActionRowBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const { version: BOT_VERSION } = require('../../package.json');
const { checkHealth } = require('../db/pool');
const { getQueue } = require('../music/manager');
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
    const voiceState = queue?.current
      ? `Playing **${queue.current.title}** (\`${formatDuration(queue.current.durationSec)}\`)`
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
        '**Voice & Music**\nQueue, skip, shuffle, loop, live volume (`1–150%`), fallback lookup.',
        '**Moderation**\nWarns, purge, timeout, kick, ban, lock, slowmode, announce, broadcast.',
        '**Leveling & Events**\nXP ranks, leaderboards, daily streaks, polls, giveaways.',
        '**Bilingual Chatter**\nIndonesian / English context replies and custom triggers.',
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
        '**v3.21.0** **3-tier Lavalink YouTube recovery** (yt-dlp direct HTTP stream → SoundCloud in Lavalink → Local Raw PCM backup) for datacenter IP blocks. Added **Neural TTS** (`/tts say/voice/channel/unbind/stop` & `n!tts`) with **Edge Neural Voices** (default Indonesian male `ArdiNeural`), Google TTS fallback, and temporary single-channel auto-unbind.',
        '**v3.20.0** Dual-engine audio: **Lavalink v4.2+ (DAVE E2EE)** primary via `shoukaku` with automatic failover to **single-pass Raw 48kHz PCM** (`@discordjs/opus` + logarithmic volume, zero double Opus encode). Fixed `0:00` displaying as `Live / Unknown` and duplicate button IDs on single-page Lyrics cards.',
        '**v3.19.0** Music end-time fix, **Recently Played** history & **Queue Finished** card. Curated community pack: `/report` (staff Ack/Dismiss), `/confess` (anonymous + staff reveal), daily **QOTD**, **5 new mini-games** (Tic-Tac-Toe, Hangman, Trivia, Number Guess, WYR), **Word Chain**, `/social` (Rep, Marriage, Badges), **Weekend 2x XP**, **GG Rewards**, and **Server Anniversaries**.',
        '**v3.18.0** Multi-platform music (**Spotify**, **Apple Music**, **YT Music**, **SoundCloud**, **JOOX**, **Deezer**, **YouTube**), **192k VBR Opus** studio audio, separate **Lyrics** card (`Show Lyrics` / `/music lyrics` / `n!lyrics`) with optional ID translation, detailed `Created at` / `Joined at` dates in `/user` & `/myinfo`, per-guild AI rate cap (`15/min`), and persisted mode-switch isolation.',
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
