'use strict';

const {
  ActionRowBuilder,
  ChannelType,
  GuildVerificationLevel,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const { checkHealth } = require('../db/pool');
const { getQueue } = require('../music/manager');
const { formatDuration } = require('../utils/format');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const VERIFICATION_LABELS = {
  [GuildVerificationLevel.None]: 'None',
  [GuildVerificationLevel.Low]: 'Low',
  [GuildVerificationLevel.Medium]: 'Medium',
  [GuildVerificationLevel.High]: 'High',
  [GuildVerificationLevel.VeryHigh]: 'Very High',
};

function buildServerInspectMenu() {
  const select = new StringSelectMenuBuilder()
    .setCustomId('server_inspect')
    .setPlaceholder('Inspect server details...')
    .addOptions([
      { label: 'View Roles', value: 'roles', emoji: '🎭', description: 'List server roles sorted by position' },
      { label: 'View Emojis', value: 'emojis', emoji: '😄', description: 'Preview custom emojis in this server' },
      { label: 'Channel Breakdown', value: 'channels', emoji: '📺', description: 'Categories, text, voice, stage & threads' },
      { label: 'Server Icon', value: 'icon', emoji: '🖼️', description: 'Full-size server icon preview' },
    ]);

  return new ActionRowBuilder().addComponents(select);
}

async function buildServerInfoPayload(guild) {
  await guild.members.fetch().catch(() => {});
  const owner = await guild.fetchOwner().catch(() => null);
  const createdTs = Math.floor(guild.createdTimestamp / 1000);

  const categoryCount = guild.channels.cache.filter((c) => c.type === ChannelType.GuildCategory).size;
  const textCount = guild.channels.cache.filter(
    (c) => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement
  ).size;
  const voiceCount = guild.channels.cache.filter((c) => c.isVoiceBased()).size;

  const bots = guild.members.cache.filter((m) => m.user.bot).size;
  const humans = Math.max(0, guild.members.cache.size - bots);
  const rolesCount = Math.max(0, guild.roles.cache.size - 1);
  const emojiCount = guild.emojis.cache.size;
  const verifyLabel = VERIFICATION_LABELS[guild.verificationLevel] || 'Unknown';
  const iconUrl = guild.iconURL({ size: 512 });

  const container = buildContainer({
    color: COLORS.BRAND,
    header: `## ${guild.name}\n**Owner:** ${owner ? owner.user.tag : 'Unknown'}\n**Members:** ${guild.memberCount.toLocaleString()} (${humans.toLocaleString()} humans • ${bots.toLocaleString()} bots)\n**Roles:** ${rolesCount} • **Emojis:** ${emojiCount}`,
    thumbnailUrl: iconUrl,
    sections: [
      `**Category Channels:** ${categoryCount}\n**Text Channels:** ${textCount}\n**Voice Channels:** ${voiceCount}`,
      `**Boost Status:** ${guild.premiumSubscriptionCount || 0} Boosts (Tier ${guild.premiumTier})\n**Verification:** ${verifyLabel}`,
    ],
    footer: `ID: ${guild.id}\nCreated <t:${createdTs}:f> (<t:${createdTs}:R>)`,
  });

  return v2Payload({ container, actionRows: [buildServerInspectMenu()] });
}

function buildRolesContainer(guild) {
  const roles = guild.roles.cache
    .filter((r) => r.id !== guild.id)
    .sort((a, b) => b.position - a.position);
  const preview = roles.first(45).map((r) => `${r}`).join(' ');
  const extra = roles.size > 45 ? `\n*...and ${roles.size - 45} more role(s).*` : '';

  return buildContainer({
    color: COLORS.BRAND,
    header: `## 🎭 Roles — ${guild.name} (${roles.size})`,
    sections: [`${preview || 'No custom roles found.'}${extra}`],
    footer: `Server ID: ${guild.id}`,
  });
}

function buildEmojisContainer(guild) {
  const emojis = [...guild.emojis.cache.values()];
  const preview = emojis.slice(0, 45).map((e) => `${e}`).join(' ');
  const extra = emojis.length > 45 ? `\n*...and ${emojis.length - 45} more emoji(s).*` : '';

  return buildContainer({
    color: COLORS.BRAND,
    header: `## 😄 Emojis — ${guild.name} (${emojis.length})`,
    sections: [`${preview || 'No custom emojis yet.'}${extra}`],
    footer: `Server ID: ${guild.id}`,
  });
}

function buildChannelsContainer(guild) {
  const categories = guild.channels.cache.filter((c) => c.type === ChannelType.GuildCategory).size;
  const text = guild.channels.cache.filter((c) => c.type === ChannelType.GuildText).size;
  const announce = guild.channels.cache.filter((c) => c.type === ChannelType.GuildAnnouncement).size;
  const voice = guild.channels.cache.filter((c) => c.type === ChannelType.GuildVoice).size;
  const stage = guild.channels.cache.filter((c) => c.type === ChannelType.GuildStageVoice).size;
  const forum = guild.channels.cache.filter((c) => c.type === ChannelType.GuildForum).size;

  return buildContainer({
    color: COLORS.BRAND,
    header: `## 📺 Channels — ${guild.name}`,
    sections: [
      `**Categories:** ${categories}\n**Text:** ${text} • **Announcement:** ${announce}\n**Voice:** ${voice} • **Stage:** ${stage}\n**Forum:** ${forum}`,
    ],
    footer: `Total cached channels: ${guild.channels.cache.size}`,
  });
}

function formatUptime(sec) {
  const s = Math.floor(sec);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

module.exports = {
  buildRolesContainer,
  buildEmojisContainer,
  buildChannelsContainer,
  data: new SlashCommandBuilder()
    .setName('server')
    .setDescription('Server information, live bot status, roles, emojis & icon.')
    .addSubcommand((sub) => sub.setName('info').setDescription('Show structured server overview card.'))
    .addSubcommand((sub) => sub.setName('status').setDescription('Show live bot health, ping, uptime & DB status.'))
    .addSubcommand((sub) => sub.setName('icon').setDescription('Display full-size server icon.'))
    .addSubcommand((sub) => sub.setName('roles').setDescription('List all roles in this server.'))
    .addSubcommand((sub) => sub.setName('emojis').setDescription('Preview custom emojis in this server.')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const { guild } = interaction;

    if (sub === 'info') {
      await interaction.deferReply();
      const payload = await buildServerInfoPayload(guild);
      await interaction.editReply(payload);
      return;
    }

    if (sub === 'status') {
      const start = Date.now();
      const dbOk = await checkHealth().catch(() => false);
      const dbLatency = Date.now() - start;
      const memMb = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
      const queue = getQueue(guild.id);
      const musicState = queue?.current
        ? `Playing **${queue.current.title}** (\`${formatDuration(queue.current.durationSec)}\`)`
        : 'Idle';

      const container = buildContainer({
        color: dbOk ? COLORS.SUCCESS : COLORS.WARNING,
        header: `## 📡 ${interaction.client.user.username} — System Status`,
        sections: [
          `**WebSocket Ping:** \`${interaction.client.ws.ping}ms\`\n**Database:** ${dbOk ? `🟢 Online (\`${dbLatency}ms\`)` : '🔴 Unreachable'}\n**Uptime:** \`${formatUptime(process.uptime())}\``,
          `**Memory (RSS):** \`${memMb} MB\`\n**Node.js:** \`${process.version}\`\n**Guilds:** \`${interaction.client.guilds.cache.size}\``,
          `**Voice / Music:** ${musicState}`,
        ],
        footer: `Nazkeeh Guard v3.0 • Components V2`,
      });

      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'icon') {
      const iconUrl = guild.iconURL({ size: 1024 });
      const container = buildContainer({
        color: COLORS.BRAND,
        header: `## 🖼️ ${guild.name} — Server Icon`,
        mediaUrl: iconUrl || undefined,
        sections: iconUrl ? [] : ['This server does not have an icon set.'],
        footer: `Requested by ${interaction.user.tag}`,
      });
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'roles') {
      await interaction.reply(v2Payload({ container: buildRolesContainer(guild), ephemeral: true }));
      return;
    }

    await interaction.reply(v2Payload({ container: buildEmojisContainer(guild), ephemeral: true }));
  },
};
