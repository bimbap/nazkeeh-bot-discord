'use strict';

const {
  ActionRowBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const { getSelfRoles, isSelfRole } = require('../db/repository');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

function buildSelfRoleSelect(guild, entries) {
  const options = [];
  for (const entry of entries) {
    const role = guild.roles.cache.get(entry.role_id);
    if (!role || role.managed || role.id === guild.id) continue;
    options.push({
      label: role.name.slice(0, 100),
      value: role.id,
      description: entry.description ? entry.description.slice(0, 100) : undefined,
    });
    if (options.length >= 25) break;
  }
  if (options.length === 0) return null;

  const select = new StringSelectMenuBuilder()
    .setCustomId('self_role_pick')
    .setPlaceholder('Toggle a role')
    .addOptions(options);
  return new ActionRowBuilder().addComponents(select);
}

module.exports = {
  buildSelfRoleSelect,
  data: new SlashCommandBuilder()
    .setName('roles')
    .setDescription('Browse, join, or leave self-assignable server roles.')
    .addStringOption((opt) =>
      opt
        .setName('action')
        .setDescription('Action')
        .setRequired(true)
        .addChoices(
          { name: 'List', value: 'list' },
          { name: 'Join', value: 'join' },
          { name: 'Leave', value: 'leave' }
        )
    )
    .addRoleOption((opt) =>
      opt.setName('role').setDescription('Role to join or leave.')
    ),

  async execute(interaction) {
    const action = interaction.options.getString('action', true);
    const { guild, member } = interaction;

    if (action === 'list') {
      await interaction.deferReply({ flags: EPHEMERAL });
      const entries = await getSelfRoles(guild.id);
      const valid = entries.filter((e) => guild.roles.cache.has(e.role_id));
      if (valid.length === 0) {
        await interaction.editReply({ content: 'No self-assignable roles configured yet.' });
        return;
      }

      const lines = valid.map((e) => {
        const desc = e.description ? ` — ${e.description}` : '';
        return `<@&${e.role_id}>${desc}`;
      });
      const container = buildContainer({
        color: COLORS.BRAND,
        header: `## Self-Roles (${valid.length})`,
        sections: [lines.join('\n').slice(0, 3800)],
        footer: 'Pick a role below to toggle it',
      });
      const row = buildSelfRoleSelect(guild, valid);
      await interaction.editReply(
        v2Payload({
          container,
          actionRows: row ? [row] : [],
          ephemeral: true,
        })
      );
      return;
    }

    const role = interaction.options.getRole('role');
    if (!role) {
      await interaction.reply({ content: 'Select a `role` to join or leave.', flags: EPHEMERAL });
      return;
    }

    const allowed = await isSelfRole(guild.id, role.id);
    if (!allowed) {
      await interaction.reply({ content: `${role} is not a self-assignable role.`, flags: EPHEMERAL });
      return;
    }

    const botMember = guild.members.me;
    if (role.managed || role.id === guild.id || (botMember && role.position >= botMember.roles.highest.position)) {
      await interaction.reply({ content: `Cannot manage ${role} (above bot role).`, flags: EPHEMERAL });
      return;
    }

    if (action === 'join') {
      if (member.roles.cache.has(role.id)) {
        await interaction.reply({ content: `You already have ${role}.`, flags: EPHEMERAL });
        return;
      }
      await member.roles.add(role, 'Self-role join');
      await interaction.reply({ content: `Added ${role}.`, flags: EPHEMERAL });
      return;
    }

    if (!member.roles.cache.has(role.id)) {
      await interaction.reply({ content: `You do not have ${role}.`, flags: EPHEMERAL });
      return;
    }
    await member.roles.remove(role, 'Self-role leave');
    await interaction.reply({ content: `Removed ${role}.`, flags: EPHEMERAL });
  },
};
