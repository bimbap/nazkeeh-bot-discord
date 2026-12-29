'use strict';

const {
  ActionRowBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const { getMarriage, getReputation, getUserLevel, getWarnings } = require('../db/repository');
const { getActiveXpBoost } = require('../features/leveling');
const { getCachedGuildSettings } = require('../social/cache');
const { buildProgressBar, formatCreatedDetail, formatJoinedDetail } = require('../utils/format');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const KEY_PERMISSIONS = [
  ['Administrator', PermissionFlagsBits.Administrator],
  ['Manage Guild', PermissionFlagsBits.ManageGuild],
  ['Manage Channels', PermissionFlagsBits.ManageChannels],
  ['Manage Roles', PermissionFlagsBits.ManageRoles],
  ['Manage Messages', PermissionFlagsBits.ManageMessages],
  ['Kick Members', PermissionFlagsBits.KickMembers],
  ['Ban Members', PermissionFlagsBits.BanMembers],
  ['Moderate Members', PermissionFlagsBits.ModerateMembers],
  ['Mention Everyone', PermissionFlagsBits.MentionEveryone],
  ['Manage Webhooks', PermissionFlagsBits.ManageWebhooks],
];

function buildUserInspectMenu(userId, { canViewWarnings = false } = {}) {
  const options = [
    { label: 'Profile', value: 'profile' },
    { label: 'Level & XP', value: 'level' },
    { label: 'Roles', value: 'roles' },
    { label: 'Permissions', value: 'permissions' },
  ];
  if (canViewWarnings) {
    options.push({ label: 'Warnings (Private)', value: 'warnings' });
  }
  options.push({ label: 'Avatar & Banner', value: 'media' });

  const select = new StringSelectMenuBuilder()
    .setCustomId(`user_inspect:${userId}`)
    .setPlaceholder('Inspect details')
    .addOptions(options);

  return new ActionRowBuilder().addComponents(select);
}

async function buildUserProfileContainer(guild, user) {
  const [member, rep, marriage] = await Promise.all([
    guild.members.fetch(user.id).catch(() => null),
    getReputation(guild.id, user.id).catch(() => ({ repCount: 0 })),
    getMarriage(guild.id, user.id).catch(() => null),
  ]);
  const avatarUrl = user.displayAvatarURL({ size: 512 });

  const rolesList = member
    ? member.roles.cache
        .filter((r) => r.id !== guild.id)
        .sort((a, b) => b.position - a.position)
    : null;
  const roleCount = rolesList ? rolesList.size : 0;
  const highestRole = rolesList && roleCount > 0 ? `${rolesList.first()}` : 'None';
  const topRoles = rolesList ? rolesList.first(12).map((r) => `${r}`).join(' ') : '';
  const socialLine = `**Rep:** \`${rep.repCount}\`${marriage ? ` · **Partner:** <@${marriage.partnerId}>` : ''}`;

  return buildContainer({
    color: member?.displayColor || COLORS.BRAND,
    header: `## ${member ? member.displayName : user.globalName || user.username}\n**Tag** ${user.tag} · ${user.bot ? 'Bot' : 'Member'}`,
    thumbnailUrl: avatarUrl,
    sections: [
      `**Created at**\n${formatCreatedDetail(user.createdTimestamp)}\n**Joined at**\n${formatJoinedDetail(member?.joinedTimestamp, guild.createdTimestamp)}`,
      `${socialLine}\n**Highest** ${highestRole}\n**Roles (${roleCount})** ${topRoles || 'None'}`,
    ],
    footer: `ID ${user.id}`,
  });
}

async function buildUserLevelContainer(guildId, user) {
  const [stats, settings] = await Promise.all([
    getUserLevel(guildId, user.id),
    getCachedGuildSettings(guildId).catch(() => null),
  ]);
  const boost = getActiveXpBoost(settings);
  const bar = buildProgressBar(stats.xpIntoLevel, stats.xpNeededForNext, 10);
  const pct = Math.min(100, Math.round((stats.xpIntoLevel / Math.max(1, stats.xpNeededForNext)) * 100));
  const rankLabel = stats.rank ? `#${stats.rank}` : '—';
  const sections = [
    `\`${bar}\` ${pct}%\n${stats.xpIntoLevel.toLocaleString()} / ${stats.xpNeededForNext.toLocaleString()} XP to Lv ${stats.level + 1}`,
    `**Streak** \`${stats.dailyStreak}d\`${stats.dailyStreak >= 10 ? ' (MAX)' : ''} · **Messages** \`${stats.messagesCount.toLocaleString()}\``,
  ];
  if (boost.active) {
    const expTs = Math.floor(boost.expiresAt.getTime() / 1000);
    sections.push(`**XP Boost Event:** \`${boost.multiplier}x\`${boost.label ? ` · ${boost.label}` : ''} · ends <t:${expTs}:R>`);
  }

  return buildContainer({
    color: COLORS.GOLD,
    header: `## ${user.username} — Level\n**Rank** \`${rankLabel}\` · **Lv** \`${stats.level}\` · **XP** \`${stats.xp.toLocaleString()}\``,
    thumbnailUrl: user.displayAvatarURL({ size: 256 }),
    sections,
    footer: `ID ${user.id}`,
  });
}

async function buildUserRolesContainer(guild, user) {
  const member = await guild.members.fetch(user.id).catch(() => null);
  const roles = member
    ? member.roles.cache
        .filter((r) => r.id !== guild.id)
        .sort((a, b) => b.position - a.position)
    : null;
  const list = roles && roles.size > 0 ? roles.first(40).map((r) => `${r}`).join(' ') : 'None';

  return buildContainer({
    color: member?.displayColor || COLORS.BRAND,
    header: `## Roles (${roles ? roles.size : 0})`,
    sections: [list],
    footer: `${user.tag} · ID ${user.id}`,
  });
}

async function buildUserMediaContainer(client, user) {
  const fetched = await client.users.fetch(user.id, { force: true });
  const bannerUrl = fetched.bannerURL({ size: 1024 });
  const avatarUrl = fetched.displayAvatarURL({ size: 1024 });

  return buildContainer({
    color: fetched.accentColor || COLORS.BRAND,
    header: `## ${fetched.tag} — Media`,
    thumbnailUrl: avatarUrl,
    mediaUrl: bannerUrl || avatarUrl,
    sections: [bannerUrl ? 'Avatar (thumbnail) and banner (gallery).' : 'Avatar only — no profile banner set.'],
    footer: `ID ${fetched.id}`,
  });
}

async function buildUserPermissionsContainer(guild, user) {
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) {
    return buildContainer({
      color: COLORS.WARNING,
      header: `## Permissions — ${user.tag}`,
      sections: ['User is not a member of this server.'],
      footer: `ID ${user.id}`,
    });
  }

  const matched = KEY_PERMISSIONS
    .filter(([, bit]) => member.permissions.has(bit))
    .map(([label]) => `\`${label}\``);
  const highest = member.roles.highest;
  const roleColor = member.displayHexColor && member.displayHexColor !== '#000000'
    ? member.displayHexColor.toUpperCase()
    : 'Default';
  const boostText = member.premiumSinceTimestamp
    ? `Boosting since <t:${Math.floor(member.premiumSinceTimestamp / 1000)}:R>`
    : 'Not boosting';

  return buildContainer({
    color: member.displayColor || COLORS.BRAND,
    header: `## Permissions — ${member.displayName}\n**Highest** ${highest} · \`${roleColor}\``,
    thumbnailUrl: user.displayAvatarURL({ size: 256 }),
    sections: [
      matched.length > 0 ? matched.join(' · ') : 'Standard member permissions.',
      `**Boost** ${boostText}`,
    ],
    footer: `ID ${user.id}`,
  });
}

async function buildUserWarningsContainer(guildId, user, viewerIsSelfOrMod) {
  if (!viewerIsSelfOrMod) {
    return buildContainer({
      color: COLORS.DANGER,
      header: '## Warnings — Restricted',
      sections: ['Only the member or moderators (`Moderate Members`) can view warning history.'],
      footer: `ID ${user.id}`,
    });
  }

  const warnings = await getWarnings(guildId, user.id, 10);
  if (warnings.length === 0) {
    return buildContainer({
      color: COLORS.SUCCESS,
      header: `## Warnings — ${user.tag}`,
      sections: ['Clean record. No warnings found.'],
      footer: 'Private view',
    });
  }

  const lines = warnings.map((w, idx) => {
    const ts = Math.floor(new Date(w.created_at).getTime() / 1000);
    return `**#${w.id}** (<t:${ts}:R>) · ${w.reason}\n> Mod <@${w.moderator_id}>`;
  });

  return buildContainer({
    color: COLORS.WARNING,
    header: `## Warnings — ${user.tag} (${warnings.length})`,
    sections: [lines.join('\n').slice(0, 3800)],
    footer: `Latest ${warnings.length} case(s) · Private view`,
  });
}

module.exports = {
  buildUserInspectMenu,
  buildUserProfileContainer,
  buildUserLevelContainer,
  buildUserRolesContainer,
  buildUserPermissionsContainer,
  buildUserWarningsContainer,
  buildUserMediaContainer,
  data: new SlashCommandBuilder()
    .setName('user')
    .setDescription('Inspect member profile, XP rank, avatar, or banner.')
    .addStringOption((opt) =>
      opt
        .setName('menu')
        .setDescription('Section to inspect')
        .setRequired(true)
        .addChoices(
          { name: 'Info', value: 'info' },
          { name: 'Rank', value: 'rank' },
          { name: 'Avatar', value: 'avatar' },
          { name: 'Banner', value: 'banner' }
        )
    )
    .addUserOption((opt) =>
      opt.setName('target').setDescription('Target member (defaults to you).')
    ),

  async execute(interaction) {
    const sub = interaction.options.getString('menu', true);
    const target = interaction.options.getUser('target') || interaction.user;

    if (sub === 'info') {
      await interaction.deferReply();
      const container = await buildUserProfileContainer(interaction.guild, target);
      const canViewWarnings =
        target.id === interaction.user.id ||
        Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers));
      await interaction.editReply(
        v2Payload({ container, actionRows: [buildUserInspectMenu(target.id, { canViewWarnings })] })
      );
      return;
    }

    if (sub === 'rank') {
      await interaction.deferReply();
      const container = await buildUserLevelContainer(interaction.guildId, target);
      await interaction.editReply(v2Payload({ container }));
      return;
    }

    if (sub === 'banner') {
      await interaction.deferReply();
      const fetched = await interaction.client.users.fetch(target.id, { force: true });
      const bannerUrl = fetched.bannerURL({ size: 1024 });
      const container = buildContainer({
        color: fetched.accentColor || COLORS.BRAND,
        header: `## ${fetched.username} — Banner`,
        mediaUrl: bannerUrl || undefined,
        sections: bannerUrl ? [] : [`${fetched.tag} has no custom profile banner.`],
      });
      await interaction.editReply(v2Payload({ container }));
      return;
    }

    const avatarUrl = target.displayAvatarURL({ size: 1024 });
    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## ${target.username} — Avatar`,
      mediaUrl: avatarUrl,
    });
    await interaction.reply(v2Payload({ container }));
  },
};
