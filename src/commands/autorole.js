'use strict';

const { PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const {
  addAutorole,
  clearPersistedRoles,
  getAutoroles,
  getGuildSettings,
  removeAutorole,
  setRolePersistEnabled,
} = require('../db/repository');
const { invalidateChatterCache } = require('../social/cache');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

function roleBlocked(role, guildId, botMember) {
  return role.managed || role.id === guildId || Boolean(botMember && role.position >= botMember.roles.highest.position);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('autorole')
    .setDescription('Configure multi join auto-roles, delays, and role persist.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub.setName('status').setDescription('Show active auto-roles and role persist status.'))
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add a role granted when members join (max 10).')
        .addRoleOption((opt) => opt.setName('role').setDescription('Role to grant.').setRequired(true))
        .addIntegerOption((opt) => opt.setName('delay_min').setDescription('Delay in minutes (0-1440, default 0).').setMinValue(0).setMaxValue(1440))
        .addBooleanOption((opt) => opt.setName('humans_only').setDescription('Skip bot accounts (default true).'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove an auto-role.')
        .addRoleOption((opt) => opt.setName('role').setDescription('Role to remove.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('persist-toggle')
        .setDescription('Restore member roles on rejoin (off by default).')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('persist-clear')
        .setDescription('Clear saved persisted roles for a user.')
        .addUserOption((opt) => opt.setName('target').setDescription('User to clear.').setRequired(true))
    ),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** permission.', flags: EPHEMERAL });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;
    const botMember = interaction.guild.members.me;

    if (sub === 'add') {
      const role = interaction.options.getRole('role', true);
      if (roleBlocked(role, guildId, botMember)) {
        await interaction.reply({ content: `Cannot manage ${role} (managed or above bot role).`, flags: EPHEMERAL });
        return;
      }
      const delayMin = interaction.options.getInteger('delay_min') ?? 0;
      const humansOnly = interaction.options.getBoolean('humans_only') ?? true;
      try {
        await addAutorole(guildId, role.id, delayMin, humansOnly);
        await interaction.reply({
          content: `Added auto-role ${role} (${humansOnly ? 'humans only' : 'all accounts'}${delayMin > 0 ? ` · delay \`${delayMin}m\`` : ' · instant'}).`,
          flags: EPHEMERAL,
        });
      } catch (error) {
        await interaction.reply({ content: error.message, flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'remove') {
      const role = interaction.options.getRole('role', true);
      const removed = await removeAutorole(guildId, role.id);
      await interaction.reply({
        content: removed ? `Removed auto-role ${role}.` : `${role} is not in auto-roles.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'persist-toggle') {
      const enabled = interaction.options.getBoolean('enabled', true);
      await setRolePersistEnabled(guildId, enabled);
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: `Role persist: **${enabled ? 'On' : 'Off'}**.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'persist-clear') {
      const target = interaction.options.getUser('target', true);
      const cleared = await clearPersistedRoles(guildId, target.id);
      await interaction.reply({
        content: cleared ? `Cleared persisted roles for **${target.tag}**.` : `No persisted roles found for **${target.tag}**.`,
        flags: EPHEMERAL,
      });
      return;
    }

    await interaction.deferReply({ flags: EPHEMERAL });
    const [settings, rows] = await Promise.all([
      getGuildSettings(guildId),
      getAutoroles(guildId),
    ]);
    const list = rows.map((r) => {
      const delay = r.delay_minutes > 0 ? ` · \`${r.delay_minutes}m\` delay` : ' · instant';
      const target = r.humans_only ? 'humans' : 'all';
      return `<@&${r.role_id}> (${target}${delay})`;
    });
    const legacy = settings?.auto_role_id ? `\n**Legacy Auto-Role** <@&${settings.auto_role_id}>` : '';
    const container = buildContainer({
      color: COLORS.BRAND,
      header: '## Auto-Roles',
      sections: [
        `**Role Persist:** ${settings?.role_persist_enabled ? '`ON`' : '`OFF`'}${legacy}`,
        list.length > 0 ? list.join('\n') : 'No multi auto-roles configured.',
      ],
      footer: `${rows.length}/10 roles configured`,
    });
    await interaction.editReply(v2Payload({ container, ephemeral: true }));
  },
};
