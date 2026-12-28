'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { getAfkStatus, getMarriage, getReputation, getUserLevel, getWarningCount } = require('../db/repository');
const { buildProgressBar, formatCreatedDetail, formatJoinedDetail } = require('../utils/format');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');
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
    .setDescription('View your profile, XP, roles, permissions, warnings, and media.')
    .addStringOption((opt) =>
      opt
        .setName('menu')
        .setDescription('Section to view')
        .setRequired(false)
        .addChoices(
          { name: 'Overview', value: 'overview' },
          { name: 'Level', value: 'level' },
          { name: 'Roles', value: 'roles' },
          { name: 'Permissions', value: 'permissions' },
          { name: 'Warnings', value: 'warnings' },
          { name: 'Media', value: 'media' }
        )
    ),

  async execute(interaction) {
    const { guild, user, member, client } = interaction;
    const view = interaction.options.getString('menu') || 'overview';
    const isPrivate = view === 'warnings';

    await interaction.deferReply(isPrivate ? { flags: EPHEMERAL } : undefined);

    if (view !== 'overview') {
      let container;
      if (view === 'level') container = await buildUserLevelContainer(guild.id, user);
      else if (view === 'roles') container = await buildUserRolesContainer(guild, user);
      else if (view === 'permissions') container = await buildUserPermissionsContainer(guild, user);
      else if (view === 'warnings') container = await buildUserWarningsContainer(guild.id, user, true);
      else container = await buildUserMediaContainer(client, user);

      await interaction.editReply(
        v2Payload({
          container,
          actionRows: [buildUserInspectMenu(user.id, { canViewWarnings: true })],
          ephemeral: isPrivate,
        })
      );
      return;
    }

    const [stats, warnCount, afk, rep, marriage] = await Promise.all([
      getUserLevel(guild.id, user.id),
      getWarningCount(guild.id, user.id),
      getAfkStatus(guild.id, user.id),
      getReputation(guild.id, user.id).catch(() => ({ repCount: 0 })),
      getMarriage(guild.id, user.id).catch(() => null),
    ]);

    const avatarUrl = user.displayAvatarURL({ size: 512 });
    const rolesList = member
      ? member.roles.cache
          .filter((r) => r.id !== guild.id)
          .sort((a, b) => b.position - a.position)
      : null;
    const highestRole = rolesList && rolesList.size > 0 ? `${rolesList.first()}` : 'None';

    const bar = buildProgressBar(stats.xpIntoLevel, stats.xpNeededForNext, 10);
    const pct = Math.min(100, Math.round((stats.xpIntoLevel / Math.max(1, stats.xpNeededForNext)) * 100));
    const rankLabel = stats.rank ? `#${stats.rank}` : '—';
    const statusText = afk
      ? `\`AFK\` — ${afk.reason} (<t:${Math.floor(new Date(afk.set_at).getTime() / 1000)}:R>)`
      : '`ACTIVE`';

    const socialLine = `**Rep:** \`${rep.repCount}\`${marriage ? ` · **Partner:** <@${marriage.partnerId}>` : ''}`;
    const container = buildContainer({
      color: member?.displayColor || COLORS.BRAND,
      header: `## ${member ? member.displayName : user.username}\n${statusText}`,
      thumbnailUrl: avatarUrl,
      sections: [
        `**Rank** \`${rankLabel}\` · **Lv** \`${stats.level}\` · **XP** \`${stats.xp.toLocaleString()}\`\n\`${bar}\` ${pct}% · Streak \`${stats.dailyStreak}d\`\n${socialLine}`,
        `**Role** ${highestRole} (${rolesList ? rolesList.size : 0}) · **Warns** \`${warnCount}\`\n**Created at**\n${formatCreatedDetail(user.createdTimestamp)}\n**Joined at**\n${formatJoinedDetail(member?.joinedTimestamp, guild.createdTimestamp)}`,
      ],
      footer: `ID ${user.id}`,
    });

    await interaction.editReply(
      v2Payload({ container, actionRows: [buildUserInspectMenu(user.id, { canViewWarnings: true })] })
    );
  },
};
