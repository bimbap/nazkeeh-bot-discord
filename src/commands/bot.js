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
        `**Ping** \`${client.ws.ping}ms\` · **DB** ${dbOk ? `● \`${dbLatency}ms\`` : '○ Offline'}\n**Uptime** \`${formatUptime(process.uptime())}\``,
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
        '**v3.16.0** Hybrid **Gemini AI persona** (`aiChatter.js` + `/chatter ai-toggle`) reading recent channel context on mention/reply with automatic fallback to the upgraded tongkrongan-style `contextIndex.js` (classic v3.15.1 snapshot archived in `src/social/archive/`).',
        '**v3.15.2** Fixed YouTube duration parsing bug (`lang=id` dotted timestamps → `lang=ms` exact seconds while preserving original Indonesian/JP/EN titles), upgraded live progress bar to `6s` ticks with native Discord `Ends <t:...:R>` countdown, and hardened ticker/prefix card sync.',
        '**v3.15.1** Chatter reply upgrade: direct replies to bot messages now trigger context responses even with ping `@OFF`, plus new bilingual `dare_challenge` & `disappointed` intents.',
        '**v3.15.0** Dynamic music suite: live progress bar, `+ Add Song` modal on player card, queue `Move to Top` / `Remove` dropdown, opt-in related-track **Autoplay**, and dedicated `#music-request` channel (`/modules music-channel-set`).',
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
