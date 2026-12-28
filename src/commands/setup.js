'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');
const {
  addXpIgnoredChannel,
  disableAuditLogChannel,
  disableAutoRole,
  disableTempVc,
  disableWelcomeChannel,
  getGuildSettings,
  removeLevelRole,
  removeXpIgnoredChannel,
  setAuditLogChannel,
  setAutoRole,
  setCommandPrefix,
  setLevelRole,
  setTempVcConfig,
  setWelcomeChannel,
} = require('../db/repository');
const { invalidateChatterCache } = require('../social/cache');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Configure welcome, audit log, auto-role, Temp VC & button role panels.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('welcome-set')
        .setDescription('Set the welcome channel and optional custom message.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Text channel.').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption((opt) => opt.setName('message').setDescription('Supports {user}, {server}, {memberCount}.'))
    )
    .addSubcommand((sub) => sub.setName('welcome-check').setDescription('Show current welcome channel.'))
    .addSubcommand((sub) => sub.setName('welcome-disable').setDescription('Disable welcome messages.'))
    .addSubcommand((sub) =>
      sub
        .setName('auditlog-set')
        .setDescription('Set audit log channel (deletes, edits, leaves).')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Text channel.').addChannelTypes(ChannelType.GuildText).setRequired(true))
    )
    .addSubcommand((sub) => sub.setName('auditlog-check').setDescription('Show current audit log channel.'))
    .addSubcommand((sub) => sub.setName('auditlog-disable').setDescription('Disable audit logging.'))
    .addSubcommand((sub) =>
      sub
        .setName('autorole-set')
        .setDescription('Auto-assign a role when new members join.')
        .addRoleOption((opt) => opt.setName('role').setDescription('Role to assign.').setRequired(true))
    )
    .addSubcommand((sub) => sub.setName('autorole-check').setDescription('Show current join auto-role.'))
    .addSubcommand((sub) => sub.setName('autorole-disable').setDescription('Disable join auto-role.'))
    .addSubcommand((sub) =>
      sub
        .setName('tempvc-set')
        .setDescription('Set Join-to-Create voice trigger channel.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Voice trigger channel.').addChannelTypes(ChannelType.GuildVoice).setRequired(true))
        .addChannelOption((opt) => opt.setName('category').setDescription('Optional category.').addChannelTypes(ChannelType.GuildCategory))
    )
    .addSubcommand((sub) => sub.setName('tempvc-check').setDescription('Show current Temp VC config.'))
    .addSubcommand((sub) => sub.setName('tempvc-disable').setDescription('Disable Temp VC.'))
    .addSubcommand((sub) =>
      sub
        .setName('level-reward-add')
        .setDescription('Grant a role automatically when a member reaches a level.')
        .addIntegerOption((opt) => opt.setName('level').setDescription('Target level (1-200).').setMinValue(1).setMaxValue(200).setRequired(true))
        .addRoleOption((opt) => opt.setName('role').setDescription('Role to grant.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('level-reward-remove')
        .setDescription('Remove a level reward role.')
        .addIntegerOption((opt) => opt.setName('level').setDescription('Level to unmap.').setMinValue(1).setMaxValue(200).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('xp-ignore')
        .setDescription('Exclude a text channel from earning XP.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Text channel.').addChannelTypes(ChannelType.GuildText).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('xp-unignore')
        .setDescription('Re-enable XP earning in a text channel.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Text channel.').addChannelTypes(ChannelType.GuildText).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('prefix-set')
        .setDescription('Set custom text command prefix for this server (default: n!).')
        .addStringOption((opt) =>
          opt.setName('prefix').setDescription('New prefix (1-5 chars, no spaces).').setMinLength(1).setMaxLength(5).setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName('prefix-check').setDescription('Show current text command prefix.'))
    .addSubcommand((sub) =>
      sub
        .setName('rolepanel')
        .setDescription('Post a button-based self-assignable role panel (1-5 roles).')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Destination channel.').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption((opt) => opt.setName('title').setDescription('Panel title.').setRequired(true))
        .addRoleOption((opt) => opt.setName('role1').setDescription('Role 1.').setRequired(true))
        .addRoleOption((opt) => opt.setName('role2').setDescription('Role 2.'))
        .addRoleOption((opt) => opt.setName('role3').setDescription('Role 3.'))
        .addRoleOption((opt) => opt.setName('role4').setDescription('Role 4.'))
        .addRoleOption((opt) => opt.setName('role5').setDescription('Role 5.'))
        .addStringOption((opt) => opt.setName('description').setDescription('Optional description.'))
    ),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** permission to configure server settings.', flags: EPHEMERAL });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;
    const settings = await getGuildSettings(guildId);

    if (sub === 'prefix-set') {
      const nextPrefix = interaction.options.getString('prefix', true);
      try {
        const saved = await setCommandPrefix(guildId, nextPrefix);
        invalidateChatterCache(guildId);
        await interaction.reply({
          content: `Server command prefix updated to \`${saved.command_prefix}\` (e.g. \`${saved.command_prefix}help\`, \`${saved.command_prefix}play\`).`,
          flags: EPHEMERAL,
        });
      } catch (error) {
        await interaction.reply({ content: error.message, flags: EPHEMERAL });
      }
      return;
    }
    if (sub === 'prefix-check') {
      const active = settings?.command_prefix || 'n!';
      await interaction.reply({
        content: `Current command prefix: \`${active}\` (e.g. \`${active}help\`).`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'welcome-set') {
      const ch = interaction.options.getChannel('channel', true);
      const msg = interaction.options.getString('message');
      await setWelcomeChannel(guildId, ch.id, msg);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Welcome channel set to ${ch}.`, flags: EPHEMERAL });
      return;
    }
    if (sub === 'welcome-check') {
      const template = settings?.welcome_message || 'Haloo {user}, selamat datang di **{server}**! Santai aja di sini, kamu member ke-#{memberCount} kita 🎉';
      await interaction.reply({
        content: settings?.welcome_channel_id
          ? `Welcome channel: <#${settings.welcome_channel_id}>\nTemplate: \`${template}\``
          : 'Welcome channel is currently disabled.',
        flags: EPHEMERAL,
      });
      return;
    }
    if (sub === 'welcome-disable') {
      await disableWelcomeChannel(guildId);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: 'Welcome messages disabled.', flags: EPHEMERAL });
      return;
    }

    if (sub === 'auditlog-set') {
      const ch = interaction.options.getChannel('channel', true);
      await setAuditLogChannel(guildId, ch.id);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Audit log channel set to ${ch}.`, flags: EPHEMERAL });
      return;
    }
    if (sub === 'auditlog-check') {
      await interaction.reply({
        content: settings?.audit_log_channel_id ? `Audit log: <#${settings.audit_log_channel_id}>` : 'Audit logging is disabled.',
        flags: EPHEMERAL,
      });
      return;
    }
    if (sub === 'auditlog-disable') {
      await disableAuditLogChannel(guildId);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: 'Audit logging disabled.', flags: EPHEMERAL });
      return;
    }

    if (sub === 'autorole-set') {
      const role = interaction.options.getRole('role', true);
      const botMember = interaction.guild.members.me;
      if (role.managed || role.id === guildId || (botMember && role.position >= botMember.roles.highest.position)) {
        await interaction.reply({ content: `Cannot assign ${role} (managed or above bot role).`, flags: EPHEMERAL });
        return;
      }
      await setAutoRole(guildId, role.id);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Auto-role set to ${role}.`, flags: EPHEMERAL });
      return;
    }
    if (sub === 'autorole-check') {
      await interaction.reply({
        content: settings?.auto_role_id ? `Auto-role: <@&${settings.auto_role_id}>` : 'Auto-role is disabled.',
        flags: EPHEMERAL,
      });
      return;
    }
    if (sub === 'autorole-disable') {
      await disableAutoRole(guildId);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: 'Auto-role disabled.', flags: EPHEMERAL });
      return;
    }

    if (sub === 'tempvc-set') {
      const ch = interaction.options.getChannel('channel', true);
      const cat = interaction.options.getChannel('category');
      await setTempVcConfig(guildId, ch.id, cat ? cat.id : null);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Temp VC trigger set to ${ch}${cat ? ` (category: **${cat.name}**)` : ''}.`, flags: EPHEMERAL });
      return;
    }
    if (sub === 'tempvc-check') {
      await interaction.reply({
        content: settings?.temp_vc_channel_id
          ? `Trigger VC: <#${settings.temp_vc_channel_id}>\nCategory: ${settings.temp_vc_category_id ? `<#${settings.temp_vc_category_id}>` : 'Same as trigger'}`
          : 'Temp VC is disabled.',
        flags: EPHEMERAL,
      });
      return;
    }
    if (sub === 'tempvc-disable') {
      await disableTempVc(guildId);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: 'Temp VC disabled.', flags: EPHEMERAL });
      return;
    }

    if (sub === 'level-reward-add') {
      const level = interaction.options.getInteger('level', true);
      const role = interaction.options.getRole('role', true);
      const botMember = interaction.guild.members.me;
      if (role.managed || role.id === guildId || (botMember && role.position >= botMember.roles.highest.position)) {
        await interaction.reply({ content: `Cannot grant ${role} (managed or above bot role).`, flags: EPHEMERAL });
        return;
      }
      await setLevelRole(guildId, level, role.id);
      await interaction.reply({ content: `Members reaching **Level ${level}** will receive ${role}.`, flags: EPHEMERAL });
      return;
    }
    if (sub === 'level-reward-remove') {
      const level = interaction.options.getInteger('level', true);
      const removed = await removeLevelRole(guildId, level);
      await interaction.reply({
        content: removed ? `Removed reward for **Level ${level}**.` : `No reward set for **Level ${level}**.`,
        flags: EPHEMERAL,
      });
      return;
    }
    if (sub === 'xp-ignore') {
      const ch = interaction.options.getChannel('channel', true);
      await addXpIgnoredChannel(guildId, ch.id);
      await interaction.reply({ content: `XP disabled in ${ch}.`, flags: EPHEMERAL });
      return;
    }
    if (sub === 'xp-unignore') {
      const ch = interaction.options.getChannel('channel', true);
      await removeXpIgnoredChannel(guildId, ch.id);
      await interaction.reply({ content: `XP re-enabled in ${ch}.`, flags: EPHEMERAL });
      return;
    }

    // rolepanel
    const channel = interaction.options.getChannel('channel', true);
    const title = interaction.options.getString('title', true);
    const description = interaction.options.getString('description') || 'Click a button below to toggle your roles.';
    const roles = [];
    const seen = new Set();
    for (let i = 1; i <= 5; i += 1) {
      const role = interaction.options.getRole(`role${i}`);
      if (role && !seen.has(role.id)) {
        seen.add(role.id);
        roles.push(role);
      }
    }
    const botMember = interaction.guild.members.me;
    for (const role of roles) {
      if (role.managed || role.id === guildId || (botMember && role.position >= botMember.roles.highest.position)) {
        await interaction.reply({ content: `Cannot manage ${role}.`, flags: EPHEMERAL });
        return;
      }
    }

    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## ${title.slice(0, 200)}`,
      sections: [description, roles.map((r) => `• ${r}`).join('\n')],
      footer: 'Self-assignable role panel',
    });
    const row = new ActionRowBuilder().addComponents(
      roles.map((r) =>
        new ButtonBuilder()
          .setCustomId(`role_toggle:${r.id}`)
          .setLabel(r.name.slice(0, 80))
          .setStyle(ButtonStyle.Secondary)
      )
    );
    await channel.send(v2Payload({ container, actionRows: [row] }));
    await interaction.reply({ content: `Role panel sent to ${channel}.`, flags: EPHEMERAL });
  },
};
