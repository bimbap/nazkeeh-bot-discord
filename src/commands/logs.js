'use strict';

const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const {
  addLogIgnoredChannel,
  clearLogCategoryChannel,
  removeLogIgnoredChannel,
  setLogCategoryChannel,
  setLogCategoryEnabled,
} = require('../db/repository');
const {
  LOG_CATEGORIES,
  LOG_CATEGORY_LABELS,
  resolveLogChannelId,
  sendLogTest,
} = require('../features/auditLog');
const { getCachedGuildSettings, invalidateChatterCache } = require('../social/cache');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const CATEGORY_CHOICES = [
  { name: 'All (Default Fallback)', value: 'all' },
  { name: 'Messages (Edit / Delete / Bulk)', value: 'message' },
  { name: 'Moderation (Ban / Kick / Mute / Honeypot)', value: 'mod' },
  { name: 'Members (Join / Leave / Roles / Nick)', value: 'member' },
  { name: 'Voice (Join / Leave / Move / State)', value: 'voice' },
  { name: 'Server (Channels / Roles / Invites)', value: 'server' },
];

const TOGGLE_CHOICES = CATEGORY_CHOICES.slice(1);

async function buildLogsStatusContainer(guild) {
  const settings = await getCachedGuildSettings(guild.id).catch(() => null);
  const disabled = new Set(
    Array.isArray(settings?.log_disabled_categories)
      ? settings.log_disabled_categories.map(String)
      : []
  );
  const ignored = Array.isArray(settings?.log_ignored_channels)
    ? settings.log_ignored_channels.map(String)
    : [];

  const defaultCh = settings?.audit_log_channel_id ? `<#${settings.audit_log_channel_id}>` : '*Not set*';
  const routes = LOG_CATEGORIES.map((cat) => {
    const label = LOG_CATEGORY_LABELS[cat];
    if (disabled.has(cat)) return `**${label}:** \`OFF\``;
    const chId = resolveLogChannelId(settings, cat);
    const keyMap = {
      message: 'log_message_channel_id',
      mod: 'log_mod_channel_id',
      member: 'log_member_channel_id',
      voice: 'log_voice_channel_id',
      server: 'log_server_channel_id',
    };
    const isDedicated = Boolean(settings?.[keyMap[cat]]);
    return `**${label}:** ${chId ? `<#${chId}>${isDedicated ? '' : ' *(fallback)*'}` : '*Not set*'}`;
  });

  const ignoredText = ignored.length > 0
    ? ignored.map((id) => `<#${id}>`).join(' ')
    : '*None*';

  return buildContainer({
    color: settings?.audit_log_channel_id || LOG_CATEGORIES.some((c) => resolveLogChannelId(settings, c))
      ? COLORS.BRAND
      : COLORS.NEUTRAL,
    header: '## Server Logger Status',
    sections: [
      `**Default Fallback:** ${defaultCh}\n${routes.join('\n')}`,
      `**Ignored Channels:** ${ignoredText}`,
    ],
    footer: 'Use /logs set · /logs toggle · /logs ignore · /logs test',
  });
}

module.exports = {
  buildLogsStatusContainer,
  data: new SlashCommandBuilder()
    .setName('logs')
    .setDescription('Configure multi-channel server event logging (messages, mod, members, voice, server).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub.setName('status').setDescription('Show active log routes, disabled categories, and ignored channels.')
    )
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Route a log category (or default fallback) to a channel.')
        .addStringOption((opt) =>
          opt.setName('category').setDescription('Log category').setRequired(true).addChoices(...CATEGORY_CHOICES)
        )
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Destination text channel')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('clear')
        .setDescription('Clear a category channel (falls back to default or disables).')
        .addStringOption((opt) =>
          opt.setName('category').setDescription('Log category').setRequired(true).addChoices(...CATEGORY_CHOICES)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('toggle')
        .setDescription('Enable or disable a specific log category.')
        .addStringOption((opt) =>
          opt.setName('category').setDescription('Log category').setRequired(true).addChoices(...TOGGLE_CHOICES)
        )
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('ON or OFF').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('ignore')
        .setDescription('Ignore message/voice logs from a specific channel.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Channel to ignore').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('unignore')
        .setDescription('Stop ignoring logs from a channel.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Channel to unignore').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('test')
        .setDescription('Send a test log card to verify routing and permissions.')
        .addStringOption((opt) =>
          opt.setName('category').setDescription('Category to test (default: all)').addChoices(...CATEGORY_CHOICES)
        )
    ),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** permission to configure logs.', flags: EPHEMERAL });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    if (sub === 'status') {
      const container = await buildLogsStatusContainer(interaction.guild);
      await interaction.reply(v2Payload({ container, ephemeral: true }));
      return;
    }

    if (sub === 'set') {
      const category = interaction.options.getString('category', true);
      const channel = interaction.options.getChannel('channel', true);
      await setLogCategoryChannel(guildId, category, channel.id);
      invalidateChatterCache(guildId);
      const label = category === 'all' ? 'Default Fallback' : LOG_CATEGORY_LABELS[category];
      await interaction.reply({
        content: `**${label}** logs routed to <#${channel.id}>.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'clear') {
      const category = interaction.options.getString('category', true);
      await clearLogCategoryChannel(guildId, category);
      invalidateChatterCache(guildId);
      const label = category === 'all' ? 'Default Fallback' : LOG_CATEGORY_LABELS[category];
      await interaction.reply({
        content: `Cleared dedicated channel for **${label}** logs.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'toggle') {
      const category = interaction.options.getString('category', true);
      const enabled = interaction.options.getBoolean('enabled', true);
      await setLogCategoryEnabled(guildId, category, enabled);
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: `**${LOG_CATEGORY_LABELS[category]}** logs are now **${enabled ? 'ON' : 'OFF'}**.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'ignore') {
      const channel = interaction.options.getChannel('channel', true);
      await addLogIgnoredChannel(guildId, channel.id);
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: `Ignored <#${channel.id}> from message/voice logging.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'unignore') {
      const channel = interaction.options.getChannel('channel', true);
      await removeLogIgnoredChannel(guildId, channel.id);
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: `Resumed logging in <#${channel.id}>.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'test') {
      await interaction.deferReply({ flags: EPHEMERAL });
      const category = interaction.options.getString('category') || 'all';
      const { sent, skipped } = await sendLogTest(interaction.guild, category);
      const lines = [];
      if (sent.length > 0) lines.push(`**Sent:**\n${sent.map((s) => `• ${s}`).join('\n')}`);
      if (skipped.length > 0) lines.push(`**Skipped (unconfigured/OFF):** \`${skipped.join(', ')}\``);
      const container = buildContainer({
        color: sent.length > 0 ? COLORS.SUCCESS : COLORS.WARNING,
        header: '## Logger Test Results',
        sections: [lines.join('\n\n') || 'No active log channels configured. Run `/logs set` first.'],
      });
      await interaction.editReply(v2Payload({ container }));
    }
  },
};
