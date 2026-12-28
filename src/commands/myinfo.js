'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { getAfkStatus, getUserLevel, getWarningCount } = require('../db/repository');
const { buildProgressBar } = require('../utils/format');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');
const {
  buildUserInspectMenu,
  buildUserLevelContainer,
  buildUserMediaContainer,
  buildUserPermissionsContainer,
  buildUserRolesContainer,
  buildUserWarningsContainer,
} = require('./user');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('myinfo')
    .setDescription('View and explore your personal profile, XP, roles, permissions, warnings & media.')
    .addStringOption((opt) =>
      opt
        .setName('menu')
        .setDescription('Jump directly to a specific personal tab')
        .setRequired(false)
        .addChoices(
          { name: 'Overview — Complete personal card', value: 'overview' },
          { name: 'Level — Rank, XP & daily streak', value: 'level' },
          { name: 'Roles — Your server roles', value: 'roles' },
          { name: 'Permissions — Key perms & boost', value: 'permissions' },
          { name: 'Warnings — Private warning history', value: 'warnings' },
          { name: 'Media — Avatar & banner', value: 'media' }
        )
    ),

  async execute(interaction) {
    const { guild, user, member, client } = interaction;
    const view = interaction.options.getString('menu') || 'overview';

    if (view !== 'overview') {
      let container;
      if (view === 'level') container = await buildUserLevelContainer(guild.id, user);
      else if (view === 'roles') container = await buildUserRolesContainer(guild, user);
      else if (view === 'permissions') container = await buildUserPermissionsContainer(guild, user);
      else if (view === 'warnings') container = await buildUserWarningsContainer(guild.id, user, true);
      else container = await buildUserMediaContainer(client, user);

      await interaction.reply(
        v2Payload({
          container,
          actionRows: [buildUserInspectMenu(user.id, { canViewWarnings: true })],
          ephemeral: view === 'warnings',
        })
      );
      return;
    }

    const [stats, warnCount, afk] = await Promise.all([
      getUserLevel(guild.id, user.id),
      getWarningCount(guild.id, user.id),
      getAfkStatus(guild.id, user.id),
    ]);

    const avatarUrl = user.displayAvatarURL({ size: 512 });
    const createdTs = Math.floor(user.createdTimestamp / 1000);
    const joinedTs = member?.joinedTimestamp ? Math.floor(member.joinedTimestamp / 1000) : null;
    const rolesList = member
      ? member.roles.cache
          .filter((r) => r.id !== guild.id)
          .sort((a, b) => b.position - a.position)
      : null;
    const highestRole = rolesList && rolesList.size > 0 ? `${rolesList.first()}` : 'None';

    const bar = buildProgressBar(stats.xpIntoLevel, stats.xpNeededForNext, 14);
    const pct = Math.min(100, Math.round((stats.xpIntoLevel / Math.max(1, stats.xpNeededForNext)) * 100));
    const rankLabel = stats.rank ? `#${stats.rank}` : 'Unranked';
    const afkText = afk
      ? `🟡 AFK — **${afk.reason}** (<t:${Math.floor(new Date(afk.set_at).getTime() / 1000)}:R>)`
      : '🟢 Active';

    const container = buildContainer({
      color: member?.displayColor || COLORS.BRAND,
      header: `## 👤 ${member ? member.displayName : user.username}\n**Username:** ${user.tag}\n**Status:** ${afkText}`,
      thumbnailUrl: avatarUrl,
      sections: [
        `**Rank:** \`${rankLabel}\` • **Level:** \`${stats.level}\` • **Total XP:** \`${stats.xp.toLocaleString()}\`\n\`${bar}\` **${pct}%** (${stats.xpIntoLevel.toLocaleString()} / ${stats.xpNeededForNext.toLocaleString()} XP)\n**Daily Streak:** 🔥 \`${stats.dailyStreak}\` day(s) • **Messages:** \`${stats.messagesCount.toLocaleString()}\``,
        `**Highest Role:** ${highestRole} (${rolesList ? rolesList.size : 0} total)\n**Warnings:** \`${warnCount}\`\n**Joined:** ${joinedTs ? `<t:${joinedTs}:f> (<t:${joinedTs}:R>)` : 'Unknown'}\n**Created:** <t:${createdTs}:R>`,
      ],
      footer: `User ID: ${user.id} • ${guild.name}`,
    });

    await interaction.reply(
      v2Payload({ container, actionRows: [buildUserInspectMenu(user.id, { canViewWarnings: true })] })
    );
  },
};
