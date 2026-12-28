'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const { version: BOT_VERSION } = require('../../package.json');
const { checkHealth } = require('../db/pool');
const { getQueue } = require('../music/manager');
const { formatDuration } = require('../utils/format');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const REPO_URL = 'https://github.com/bimbap/nazkeeh-bot-discord';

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
    .setPlaceholder('Explore bot information...')
    .addOptions([
      { label: 'About', value: 'about', emoji: '🤖', description: 'Identity, stack & quick links', default: active === 'about' },
      { label: 'Live Stats', value: 'stats', emoji: '📊', description: 'Ping, DB latency, RAM & music state', default: active === 'stats' },
      { label: 'Features', value: 'features', emoji: '✨', description: 'Core modules & capabilities', default: active === 'features' },
      { label: 'Changelog', value: 'changelog', emoji: '📝', description: 'Recent release notes', default: active === 'changelog' },
    ]);

  return new ActionRowBuilder().addComponents(select);
}

function buildBotLinksRow() {
  const repoBtn = new ButtonBuilder()
    .setLabel('GitHub Repository')
    .setStyle(ButtonStyle.Link)
    .setURL(REPO_URL)
    .setEmoji('📦');

  return new ActionRowBuilder().addComponents(repoBtn);
}

async function buildBotContainer(client, guild, view = 'about') {
  const avatarUrl = client.user?.displayAvatarURL({ size: 512 });

  if (view === 'stats') {
    const start = Date.now();
    const dbOk = await checkHealth().catch(() => false);
    const dbLatency = Date.now() - start;
    const mem = process.memoryUsage();
    const rssMb = (mem.rss / 1024 / 1024).toFixed(1);
    const heapMb = (mem.heapUsed / 1024 / 1024).toFixed(1);
    const cachedMembers = client.guilds.cache.reduce((acc, g) => acc + g.memberCount, 0);
    const queue = guild ? getQueue(guild.id) : null;
    const musicState = queue?.current
      ? `Playing **${queue.current.title}** (\`${formatDuration(queue.current.durationSec)}\`)`
      : 'Idle';

    return buildContainer({
      color: dbOk ? COLORS.SUCCESS : COLORS.WARNING,
      header: `## 📊 ${client.user?.username || 'Nazkeeh Guard'} — Live Stats\nReal-time runtime & infrastructure telemetry.`,
      thumbnailUrl: avatarUrl,
      sections: [
        `**WebSocket Ping:** \`${client.ws.ping}ms\`\n**Database:** ${dbOk ? `🟢 Online (\`${dbLatency}ms\`)` : '🔴 Unreachable'}\n**Uptime:** \`${formatUptime(process.uptime())}\``,
        `**Memory:** RSS \`${rssMb} MB\` • Heap \`${heapMb} MB\`\n**Guilds:** \`${client.guilds.cache.size}\` • **Total Members:** \`${cachedMembers.toLocaleString()}\`\n**Commands:** \`${client.commands.size}\` top-level groups`,
        `**Voice / Music:** ${musicState}\n**Runtime:** Node.js \`${process.version}\` (${process.platform})`,
      ],
      footer: `Nazkeeh Guard v${BOT_VERSION} • Live snapshot`,
    });
  }

  if (view === 'features') {
    return buildContainer({
      color: COLORS.BRAND,
      header: `## ✨ ${client.user?.username || 'Nazkeeh Guard'} — Features\nModular community engine built for speed & readability.`,
      thumbnailUrl: avatarUrl,
      sections: [
        `**🎨 Native Components V2 UI**\nDyno-style clean containers, native dividers, thumbnails & dropdown menus.`,
        `**🧠 Bilingual Context-Index Persona**\nUnderstands Indonesian & English intents (banter, mood, coding, campus, greetings) with anti-repeat memory & ambient replies.`,
        `**🎧 Modern Voice Streaming**\n\`@discordjs/voice\` 0.19 (DAVE E2EE), \`yt-dlp\` + SoundCloud fallback, live volume (1–150%) & playful voice reactions.`,
        `**🏆 Leveling, Events & Self-Inspection**\nXP ranks, leaderboards, daily streaks, polls, giveaways, temp VC, role panels, and deep \`/myinfo\` / \`/user\` inspection tabs.`,
      ],
      footer: `Nazkeeh Guard v${BOT_VERSION} • Type /help to browse all commands`,
    });
  }

  if (view === 'changelog') {
    return buildContainer({
      color: COLORS.GOLD,
      header: `## 📝 ${client.user?.username || 'Nazkeeh Guard'} — Changelog\nLatest milestones from the repository.`,
      thumbnailUrl: avatarUrl,
      sections: [
        `**v3.3.0** — Added \`/bot [menu]\` explorer (About, Stats, Features, Changelog) & expanded \`/myinfo [menu]\` + \`/user\` dropdown with **Permissions** & **Warnings** tabs.`,
        `**v3.2.0** — Switched user-facing commands to single-row required choice pickers (\`/server\`, \`/user\`, \`/music\`, \`/level\`, \`/fun\`). Moved admin leveling setup into \`/setup\`.`,
        `**v3.1.0** — Expanded bilingual (ID/EN) context-index to 22 weighted intents, short ping playful replies & ambient anti-spam cooldowns.`,
        `**v3.0.0** — Standalone public release with native **Components V2**, PostgreSQL schema isolation & voice 0.19 DAVE E2EE pipeline.`,
      ],
      footer: `Repository: github.com/bimbap/nazkeeh-bot-discord`,
    });
  }

  return buildContainer({
    color: COLORS.BRAND,
    header: `## 🤖 ${client.user?.username || 'Nazkeeh Guard'} — About\nModern community Discord bot built with **Components V2**.`,
    thumbnailUrl: avatarUrl,
    sections: [
      `**Version:** \`v${BOT_VERSION}\`\n**Command Groups:** \`${client.commands.size}\` categorized slash commands\n**License:** MIT (Open Source)`,
      `**Tech Stack**\n• \`discord.js\` v14 (Components V2)\n• \`@discordjs/voice\` v0.19 + DAVE E2EE\n• \`PostgreSQL\` (isolated schema, pooled)\n• \`Node.js\` \`${process.version}\``,
      `**Quick Start**\nTry \`/help\`, \`/myinfo\`, \`/server info\`, \`/music play\`, or mention me directly!`,
    ],
    footer: `Nazkeeh Guard v${BOT_VERSION} • Select a tab below to explore more`,
  });
}

module.exports = {
  buildBotMenu,
  buildBotLinksRow,
  buildBotContainer,
  data: new SlashCommandBuilder()
    .setName('bot')
    .setDescription('Explore information, live stats, features & changelog about this bot.')
    .addStringOption((opt) =>
      opt
        .setName('menu')
        .setDescription('Pick what you want to view')
        .setRequired(true)
        .addChoices(
          { name: 'About — Identity & stack', value: 'about' },
          { name: 'Stats — Ping, DB & memory', value: 'stats' },
          { name: 'Features — Capabilities', value: 'features' },
          { name: 'Changelog — Release notes', value: 'changelog' }
        )
    ),

  async execute(interaction) {
    const view = interaction.options.getString('menu', true);
    const container = await buildBotContainer(interaction.client, interaction.guild, view);
    await interaction.reply(
      v2Payload({
        container,
        actionRows: [buildBotMenu(view), buildBotLinksRow()],
      })
    );
  },
};
