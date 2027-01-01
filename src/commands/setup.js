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
  addSelfRole,
  addXpIgnoredChannel,
  disableAuditLogChannel,
  disableAutoRole,
  disableGoodbyeChannel,
  disableStarboard,
  disableTempVc,
  disableWelcomeChannel,
  getGuildSettings,
  getSelfRoles,
  removeLevelRole,
  removeSelfRole,
  removeXpIgnoredChannel,
  setAuditLogChannel,
  setAutoRole,
  setCommandPrefix,
  setDefaultMusicVolume,
  setGoodbyeChannel,
  setLevelRole,
  setStarboardConfig,
  setTempVcConfig,
  setTicketConfig,
  setWelcomeChannel,
} = require('../db/repository');
const { invalidateChatterCache } = require('../social/cache');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

function roleBlocked(role, guildId, botMember) {
  return role.managed || role.id === guildId || (botMember && role.position >= botMember.roles.highest.position);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Configure server modules, panels, prefix, and self-roles.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub.setName('status').setDescription('Show all server setup settings.'))
    .addSubcommand((sub) =>
      sub
        .setName('prefix-set')
        .setDescription('Set custom text command prefix (default: n!).')
        .addStringOption((opt) => opt.setName('prefix').setDescription('1-5 chars, no spaces.').setMinLength(1).setMaxLength(5).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('music-volume-set')
        .setDescription('Set default server music volume (1-150%).')
        .addIntegerOption((opt) => opt.setName('percent').setDescription('Default volume (1-150).').setMinValue(1).setMaxValue(150).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('welcome')
        .setDescription('Enable or disable welcome messages.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('Enable or disable welcome messages.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Text channel (required when enabling).').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addStringOption((opt) => opt.setName('message').setDescription('Supports {user}, {server}, {memberCount}.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('goodbye')
        .setDescription('Enable or disable goodbye messages.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('Enable or disable goodbye messages.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Text channel (required when enabling).').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addStringOption((opt) => opt.setName('message').setDescription('Supports {user}, {server}, {memberCount}.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('auditlog')
        .setDescription('Enable or disable audit log channel.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('Enable or disable audit logging.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Text channel (required when enabling).').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('autorole')
        .setDescription('Enable or disable join auto-role.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('Enable or disable join auto-role.').setRequired(true))
        .addRoleOption((opt) => opt.setName('role').setDescription('Role to assign (required when enabling).'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('tempvc')
        .setDescription('Enable or disable Join-to-Create Temp VC.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('Enable or disable Temp VC.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Voice trigger channel (required when enabling).').addChannelTypes(ChannelType.GuildVoice))
        .addChannelOption((opt) => opt.setName('category').setDescription('Optional category.').addChannelTypes(ChannelType.GuildCategory))
    )
    .addSubcommand((sub) =>
      sub
        .setName('starboard')
        .setDescription('Enable or disable starboard for starred messages.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('Enable or disable starboard.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Starboard channel (required when enabling).').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addIntegerOption((opt) => opt.setName('threshold').setDescription('Stars needed (1-25, default 3).').setMinValue(1).setMaxValue(25))
    )
    .addSubcommand((sub) =>
      sub
        .setName('selfrole-add')
        .setDescription('Add a role to /roles self-assignable list.')
        .addRoleOption((opt) => opt.setName('role').setDescription('Role to expose.').setRequired(true))
        .addStringOption((opt) => opt.setName('description').setDescription('Short description.').setMaxLength(100))
    )
    .addSubcommand((sub) =>
      sub
        .setName('selfrole-remove')
        .setDescription('Remove a role from /roles self-assignable list.')
        .addRoleOption((opt) => opt.setName('role').setDescription('Role to remove.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('level-reward-add')
        .setDescription('Grant a role automatically at a level.')
        .addIntegerOption((opt) => opt.setName('level').setDescription('Level (1-200).').setMinValue(1).setMaxValue(200).setRequired(true))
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
        .setDescription('Exclude a channel from earning XP.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Text channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('xp-unignore')
        .setDescription('Re-enable XP earning in a channel.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Text channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('rolepanel')
        .setDescription('Post a button role panel (1-5 roles).')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Destination channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
        .addStringOption((opt) => opt.setName('title').setDescription('Panel title.').setRequired(true))
        .addRoleOption((opt) => opt.setName('role1').setDescription('Role 1.').setRequired(true))
        .addRoleOption((opt) => opt.setName('role2').setDescription('Role 2.'))
        .addRoleOption((opt) => opt.setName('role3').setDescription('Role 3.'))
        .addRoleOption((opt) => opt.setName('role4').setDescription('Role 4.'))
        .addRoleOption((opt) => opt.setName('role5').setDescription('Role 5.'))
        .addStringOption((opt) => opt.setName('description').setDescription('Optional description.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('verify-panel')
        .setDescription('Post a 1-click verification button panel.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Destination channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
        .addRoleOption((opt) => opt.setName('role').setDescription('Verified member role.').setRequired(true))
        .addStringOption((opt) => opt.setName('title').setDescription('Optional panel title.'))
        .addStringOption((opt) => opt.setName('description').setDescription('Optional panel description.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('ticket-panel')
        .setDescription('Post a support ticket panel and save ticket settings.')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Destination channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
        .addChannelOption((opt) => opt.setName('category').setDescription('Category for ticket channels.').addChannelTypes(ChannelType.GuildCategory))
        .addRoleOption((opt) => opt.setName('support_role').setDescription('Support staff role.'))
        .addStringOption((opt) => opt.setName('title').setDescription('Optional panel title.'))
        .addStringOption((opt) => opt.setName('description').setDescription('Optional panel description.'))
    ),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** permission.', flags: EPHEMERAL });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;
    const botMember = interaction.guild.members.me;

    if (sub === 'status') {
      await interaction.deferReply({ flags: EPHEMERAL });
      const [settings, selfRoles] = await Promise.all([
        getGuildSettings(guildId),
        getSelfRoles(guildId),
      ]);
      const prefix = settings?.command_prefix || 'n!';
      const fmtCh = (id) => (id ? `<#${id}>` : '`OFF`');
      const fmtRole = (id) => (id ? `<@&${id}>` : '`OFF`');
      const container = buildContainer({
        color: COLORS.BRAND,
        header: '## Setup Status',
        sections: [
          `**Prefix:** \`${prefix}\` · **Music Vol:** \`${settings?.default_music_volume ?? 100}%\`\n**Welcome:** ${fmtCh(settings?.welcome_channel_id)}\n**Goodbye:** ${fmtCh(settings?.goodbye_channel_id)}\n**Audit Log:** ${fmtCh(settings?.audit_log_channel_id)}`,
          `**Auto-Role:** ${fmtRole(settings?.auto_role_id)}\n**Temp VC:** ${fmtCh(settings?.temp_vc_channel_id)}\n**Starboard:** ${settings?.starboard_channel_id ? `<#${settings.starboard_channel_id}> (★ ${settings.starboard_threshold || 3})` : '`OFF`'}`,
          `**Tickets:** ${settings?.ticket_support_role_id ? `<@&${settings.ticket_support_role_id}>` : 'Staff default'} · **Self-Roles:** \`${selfRoles.length}\``,
        ],
      });
      await interaction.editReply(v2Payload({ container, ephemeral: true }));
      return;
    }

    if (sub === 'music-volume-set') {
      const percent = interaction.options.getInteger('percent', true);
      const saved = await setDefaultMusicVolume(guildId, percent);
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: `Default music volume set to \`${saved.default_music_volume}%\`.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'prefix-set') {
      const nextPrefix = interaction.options.getString('prefix', true);
      try {
        const saved = await setCommandPrefix(guildId, nextPrefix);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Prefix updated to \`${saved.command_prefix}\`.`, flags: EPHEMERAL });
      } catch (error) {
        await interaction.reply({ content: error.message, flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'welcome') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (!enabled) {
        await disableWelcomeChannel(guildId);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Welcome disabled.', flags: EPHEMERAL });
        return;
      }
      const ch = interaction.options.getChannel('channel');
      if (!ch) { await interaction.reply({ content: 'Provide a `channel` when enabling welcome messages.', flags: EPHEMERAL }); return; }
      const msg = interaction.options.getString('message');
      await setWelcomeChannel(guildId, ch.id, msg);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Welcome set to ${ch}.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'goodbye') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (!enabled) {
        await disableGoodbyeChannel(guildId);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Goodbye disabled.', flags: EPHEMERAL });
        return;
      }
      const ch = interaction.options.getChannel('channel');
      if (!ch) { await interaction.reply({ content: 'Provide a `channel` when enabling goodbye messages.', flags: EPHEMERAL }); return; }
      const msg = interaction.options.getString('message');
      await setGoodbyeChannel(guildId, ch.id, msg);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Goodbye set to ${ch}.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'auditlog') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (!enabled) {
        await disableAuditLogChannel(guildId);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Audit log disabled.', flags: EPHEMERAL });
        return;
      }
      const ch = interaction.options.getChannel('channel');
      if (!ch) { await interaction.reply({ content: 'Provide a `channel` when enabling audit logging.', flags: EPHEMERAL }); return; }
      await setAuditLogChannel(guildId, ch.id);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Audit log set to ${ch}.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'autorole') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (!enabled) {
        await disableAutoRole(guildId);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Auto-role disabled.', flags: EPHEMERAL });
        return;
      }
      const role = interaction.options.getRole('role');
      if (!role) { await interaction.reply({ content: 'Provide a `role` when enabling auto-role.', flags: EPHEMERAL }); return; }
      if (roleBlocked(role, guildId, botMember)) {
        await interaction.reply({ content: `Cannot assign ${role}.`, flags: EPHEMERAL });
        return;
      }
      await setAutoRole(guildId, role.id);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Auto-role set to ${role}.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'tempvc') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (!enabled) {
        await disableTempVc(guildId);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Temp VC disabled.', flags: EPHEMERAL });
        return;
      }
      const ch = interaction.options.getChannel('channel');
      if (!ch) { await interaction.reply({ content: 'Provide a voice `channel` when enabling Temp VC.', flags: EPHEMERAL }); return; }
      const cat = interaction.options.getChannel('category');
      await setTempVcConfig(guildId, ch.id, cat ? cat.id : null);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Temp VC trigger set to ${ch}.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'starboard') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (!enabled) {
        await disableStarboard(guildId);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Starboard disabled.', flags: EPHEMERAL });
        return;
      }
      const ch = interaction.options.getChannel('channel');
      if (!ch) { await interaction.reply({ content: 'Provide a `channel` when enabling starboard.', flags: EPHEMERAL }); return; }
      const threshold = interaction.options.getInteger('threshold') || 3;
      await setStarboardConfig(guildId, ch.id, threshold);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Starboard set to ${ch} (★ \`${threshold}\`).`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'selfrole-add') {
      const role = interaction.options.getRole('role', true);
      const desc = interaction.options.getString('description');
      if (roleBlocked(role, guildId, botMember)) {
        await interaction.reply({ content: `Cannot manage ${role}.`, flags: EPHEMERAL });
        return;
      }
      await addSelfRole(guildId, role.id, desc);
      await interaction.reply({ content: `Added ${role} to \`/roles\`.`, flags: EPHEMERAL });
      return;
    }
    if (sub === 'selfrole-remove') {
      const role = interaction.options.getRole('role', true);
      const removed = await removeSelfRole(guildId, role.id);
      await interaction.reply({
        content: removed ? `Removed ${role} from \`/roles\`.` : `${role} was not in \`/roles\`.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'level-reward-add') {
      const level = interaction.options.getInteger('level', true);
      const role = interaction.options.getRole('role', true);
      if (roleBlocked(role, guildId, botMember)) {
        await interaction.reply({ content: `Cannot grant ${role}.`, flags: EPHEMERAL });
        return;
      }
      await setLevelRole(guildId, level, role.id);
      await interaction.reply({ content: `Lv \`${level}\` reward set to ${role}.`, flags: EPHEMERAL });
      return;
    }
    if (sub === 'level-reward-remove') {
      const level = interaction.options.getInteger('level', true);
      const removed = await removeLevelRole(guildId, level);
      await interaction.reply({
        content: removed ? `Removed reward for Lv \`${level}\`.` : `No reward set for Lv \`${level}\`.`,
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
      await interaction.reply({ content: `XP enabled in ${ch}.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'verify-panel') {
      const channel = interaction.options.getChannel('channel', true);
      const role = interaction.options.getRole('role', true);
      if (roleBlocked(role, guildId, botMember)) {
        await interaction.reply({ content: `Cannot assign ${role}.`, flags: EPHEMERAL });
        return;
      }
      const title = interaction.options.getString('title') || 'Verification';
      const description = interaction.options.getString('description') || `Click below to verify and unlock access with ${role}.`;
      const container = buildContainer({
        color: COLORS.SUCCESS,
        header: `## ${title.slice(0, 200)}`,
        sections: [description.slice(0, 2000)],
      });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`verify_role:${role.id}`)
          .setLabel('Verify')
          .setStyle(ButtonStyle.Success)
      );
      await channel.send(v2Payload({ container, actionRows: [row] }));
      await interaction.reply({ content: `Verify panel sent to ${channel}.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'ticket-panel') {
      const channel = interaction.options.getChannel('channel', true);
      const category = interaction.options.getChannel('category');
      const supportRole = interaction.options.getRole('support_role');
      const title = interaction.options.getString('title') || 'Support Tickets';
      const description = interaction.options.getString('description') || 'Click below to open a private ticket with server staff.';
      await setTicketConfig(guildId, category ? category.id : null, supportRole ? supportRole.id : null);
      invalidateChatterCache(guildId);
      const container = buildContainer({
        color: COLORS.BRAND,
        header: `## ${title.slice(0, 200)}`,
        sections: [description.slice(0, 2000)],
      });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('ticket_open')
          .setLabel('Open Ticket')
          .setStyle(ButtonStyle.Primary)
      );
      await channel.send(v2Payload({ container, actionRows: [row] }));
      await interaction.reply({ content: `Ticket panel sent to ${channel}.`, flags: EPHEMERAL });
      return;
    }

    // rolepanel
    const channel = interaction.options.getChannel('channel', true);
    const title = interaction.options.getString('title', true);
    const description = interaction.options.getString('description') || 'Select a button below to toggle a role.';
    const roles = [];
    const seen = new Set();
    for (let i = 1; i <= 5; i += 1) {
      const role = interaction.options.getRole(`role${i}`);
      if (role && !seen.has(role.id)) {
        seen.add(role.id);
        roles.push(role);
      }
    }
    for (const role of roles) {
      if (roleBlocked(role, guildId, botMember)) {
        await interaction.reply({ content: `Cannot manage ${role}.`, flags: EPHEMERAL });
        return;
      }
    }
    for (const role of roles) {
      await addSelfRole(guildId, role.id, null).catch(() => {});
    }

    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## ${title.slice(0, 200)}`,
      sections: [description, roles.map((r) => `• ${r}`).join('\n')],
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
