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
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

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
    .setPlaceholder('Inspect details')
    .addOptions([
      { label: 'Roles', value: 'roles' },
      { label: 'Emojis', value: 'emojis' },
      { label: 'Channels', value: 'channels' },
      { label: 'Icon', value: 'icon' },
    ]);

  return new ActionRowBuilder().addComponents(select);
}

async function buildServerInfoPayload(guild) {
  await guild.members.fetch().catch(() => {});
  const owner = await guild.fetchOwner().catch(() => null);
  const createdTs = Math.floor(guild.createdTimestamp / 1000);

  const categories = guild.channels.cache.filter((c) => c.type === ChannelType.GuildCategory).size;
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
    header: `## ${guild.name}\n**Owner** ${owner ? owner.user.tag : 'Unknown'}\n**Members** \`${guild.memberCount.toLocaleString()}\` (${humans} humans · ${bots} bots)`,
    thumbnailUrl: iconUrl,
    sections: [
      `**Categories** \`${categories}\` · **Text** \`${textCount}\` · **Voice** \`${voiceCount}\`\n**Roles** \`${rolesCount}\` · **Emojis** \`${emojiCount}\``,
      `**Boosts** \`${guild.premiumSubscriptionCount || 0}\` (Tier ${guild.premiumTier}) · **Verify** ${verifyLabel}`,
    ],
    footer: `ID ${guild.id} · Created <t:${createdTs}:R>`,
  });

  return v2Payload({ container, actionRows: [buildServerInspectMenu()] });
}

function buildRolesContainer(guild) {
  const roles = guild.roles.cache
    .filter((r) => r.id !== guild.id)
    .sort((a, b) => b.position - a.position);
  const preview = roles.first(45).map((r) => `${r}`).join(' ');
  const extra = roles.size > 45 ? `\n+${roles.size - 45} more` : '';

  return buildContainer({
    color: COLORS.BRAND,
    header: `## Roles (${roles.size})`,
    sections: [`${preview || 'No custom roles.'}${extra}`],
    footer: guild.name,
  });
}

function buildEmojisContainer(guild) {
  const emojis = [...guild.emojis.cache.values()];
  const preview = emojis.slice(0, 45).map((e) => `${e}`).join(' ');
  const extra = emojis.length > 45 ? `\n+${emojis.length - 45} more` : '';

  return buildContainer({
    color: COLORS.BRAND,
    header: `## Emojis (${emojis.length})`,
    sections: [`${preview || 'No custom emojis.'}${extra}`],
    footer: guild.name,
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
    header: `## Channels — ${guild.name}`,
    sections: [
      `**Categories** \`${categories}\` · **Forum** \`${forum}\`\n**Text** \`${text}\` · **News** \`${announce}\`\n**Voice** \`${voice}\` · **Stage** \`${stage}\``,
    ],
    footer: `${guild.channels.cache.size} cached`,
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
    .setDescription('Server overview, bot status, icon, roles, and emojis.')
    .addStringOption((opt) =>
      opt
        .setName('menu')
        .setDescription('Section to view')
        .setRequired(true)
        .addChoices(
          { name: 'Info', value: 'info' },
          { name: 'Status', value: 'status' },
          { name: 'Icon', value: 'icon' },
          { name: 'Roles', value: 'roles' },
          { name: 'Emojis', value: 'emojis' },
          { name: 'Role Info', value: 'roleinfo' },
          { name: 'Member Count', value: 'membercount' }
        )
    )
    .addRoleOption((opt) =>
      opt.setName('role').setDescription('Role to inspect (for Role Info).')
    ),

  async execute(interaction) {
    const sub = interaction.options.getString('menu', true);
    const { guild } = interaction;

    if (sub === 'info') {
      await interaction.deferReply();
      const payload = await buildServerInfoPayload(guild);
      await interaction.editReply(payload);
      return;
    }

    if (sub === 'status') {
      await interaction.deferReply();
      const start = Date.now();
      const dbOk = await checkHealth().catch(() => false);
      const dbLatency = Date.now() - start;
      const memMb = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
      const queue = getQueue(guild.id);
      const voiceState = queue?.current
        ? `Playing **${queue.current.title}** (\`${formatDuration(queue.current.durationSec)}\`)`
        : 'Idle';

      const container = buildContainer({
        color: dbOk ? COLORS.SUCCESS : COLORS.WARNING,
        header: '## System Status',
        sections: [
          `**Ping:** \`${interaction.client.ws.ping}ms\` · **DB:** ${dbOk ? `\`ONLINE\` (\`${dbLatency}ms\`)` : '`OFFLINE`'}\n**Uptime:** \`${formatUptime(process.uptime())}\``,
          `**Memory** \`${memMb} MB\` · **Guilds** \`${interaction.client.guilds.cache.size}\`\n**Voice** ${voiceState}`,
        ],
        footer: `Node.js ${process.version}`,
      });

      await interaction.editReply(v2Payload({ container }));
      return;
    }

    if (sub === 'icon') {
      const iconUrl = guild.iconURL({ size: 1024 });
      const container = buildContainer({
        color: COLORS.BRAND,
        header: `## ${guild.name} — Icon`,
        mediaUrl: iconUrl || undefined,
        sections: iconUrl ? [] : ['No server icon set.'],
      });
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'roles') {
      await interaction.reply(v2Payload({ container: buildRolesContainer(guild), ephemeral: true }));
      return;
    }

    if (sub === 'roleinfo') {
      const role = interaction.options.getRole('role');
      if (!role) {
        await interaction.reply({ content: 'Select a `role` to inspect.', flags: EPHEMERAL });
        return;
      }
      await guild.members.fetch().catch(() => {});
      const createdTs = Math.floor(role.createdTimestamp / 1000);
      const hex = role.hexColor && role.hexColor !== '#000000' ? role.hexColor.toUpperCase() : 'Default';
      const flags = [
        role.hoist ? 'Hoisted' : null,
        role.mentionable ? 'Mentionable' : null,
        role.managed ? 'Managed' : null,
      ].filter(Boolean).join(' · ') || 'Standard';

      const container = buildContainer({
        color: role.color || COLORS.BRAND,
        header: `## ${role.name}`,
        sections: [
          `**Color** \`${hex}\` · **Position** \`${role.position}\`\n**Members** \`${role.members.size}\` · **Flags** ${flags}`,
        ],
        footer: `ID ${role.id} · Created <t:${createdTs}:R>`,
      });
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'membercount') {
      await interaction.deferReply();
      await guild.members.fetch().catch(() => {});
      const bots = guild.members.cache.filter((m) => m.user.bot).size;
      const humans = Math.max(0, guild.members.cache.size - bots);
      const container = buildContainer({
        color: COLORS.BRAND,
        header: `## ${guild.name} — Members`,
        sections: [
          `**Total** \`${guild.memberCount.toLocaleString()}\` · **Humans** \`${humans.toLocaleString()}\` · **Bots** \`${bots.toLocaleString()}\``,
          `**Boosts** \`${guild.premiumSubscriptionCount || 0}\` (Tier ${guild.premiumTier})`,
        ],
      });
      await interaction.editReply(v2Payload({ container }));
      return;
    }

    await interaction.reply(v2Payload({ container: buildEmojisContainer(guild), ephemeral: true }));
  },
};
