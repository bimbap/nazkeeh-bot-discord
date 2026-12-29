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
        `**Voice** ${voiceState}`,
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
        '**Voice, Music & TTS**\nHigh-clarity stereo voice audio, Spotify/Apple/YT Music/SoundCloud/Deezer/JOOX (up to 200-track playlists), paginated Lyrics (Romaji/ID), and auto-VC Neural TTS (`/speak`).',
        '**Games & Social**\n9 interactive mini-games (`110+` Trivia, True/False, Scramble, Hangman, WYR, Connect 4, etc.) with win streaks & leaderboards, `/social` (rep, marry, badges), Word Chain, and daily QOTD.',
        '**Moderation & Community**\n24 `/mod` actions, opt-in `/automod` (invites, mentions, anti-spam, words), `/report`, anonymous `/confess`, leveling + Weekend 2x XP, polls, giveaways, reminders, and tickets.',
        '**Hybrid AI Persona**\nSmart AI persona with switchable `/chatter mode` (`tongkrongan` / `santai` / `campur`), lightweight Q&A, and bilingual 2020–2026 ID/EN context-index fallback.',
      ],
      footer: `v${BOT_VERSION} · Run /help for commands`,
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
      'All-in-one community bot for **Nazkeeh Squad** — music, voice TTS, mini-games, leveling, moderation, and smart server chatter.',
    ],
    footer: `v${BOT_VERSION} · /help or ${activePrefix}help`,
  });
}

module.exports = {
  buildBotMenu,
  buildBotContainer,
  data: new SlashCommandBuilder()
    .setName('bot')
    .setDescription('Bot overview, stats, and features.')
    .addStringOption((opt) =>
      opt
        .setName('menu')
        .setDescription('Section to view')
        .setRequired(true)
        .addChoices(
          { name: 'About', value: 'about' },
          { name: 'Stats', value: 'stats' },
          { name: 'Features', value: 'features' }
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
