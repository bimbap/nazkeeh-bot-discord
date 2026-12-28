'use strict';

const {
  ActionRowBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const { getUserLevel, getWarnings } = require('../db/repository');
const { buildProgressBar } = require('../utils/format');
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
    { label: 'Profile Overview', value: 'profile', emoji: '👤' },
    { label: 'Level & XP Progress', value: 'level', emoji: '🏆' },
    { label: 'Roles List', value: 'roles', emoji: '🎭' },
    { label: 'Key Permissions', value: 'permissions', emoji: '🔐' },
  ];
  if (canViewWarnings) {
    options.push({ label: 'Warnings (Private)', value: 'warnings', emoji: '⚠️' });
  }
  options.push({ label: 'Avatar & Banner', value: 'media', emoji: '🖼️' });

  const select = new StringSelectMenuBuilder()
    .setCustomId(`user_inspect:${userId}`)
    .setPlaceholder('Inspect member details...')
    .addOptions(options);

  return new ActionRowBuilder().addComponents(select);
}

async function buildUserProfileContainer(guild, user) {
  const member = await guild.members.fetch(user.id).catch(() => null);
  const avatarUrl = user.displayAvatarURL({ size: 512 });
  const createdTs = Math.floor(user.createdTimestamp / 1000);
  const joinedTs = member?.joinedTimestamp ? Math.floor(member.joinedTimestamp / 1000) : null;

  const rolesList = member
    ? member.roles.cache
        .filter((r) => r.id !== guild.id)
        .sort((a, b) => b.position - a.position)
    : null;
  const roleCount = rolesList ? rolesList.size : 0;
  const highestRole = rolesList && roleCount > 0 ? `${rolesList.first()}` : 'None';
  const topRoles = rolesList ? rolesList.first(12).map((r) => `${r}`).join(' ') : '';

  return buildContainer({
    color: member?.displayColor || COLORS.BRAND,
    header: `## ${member ? member.displayName : user.globalName || user.username}\n**Username:** ${user.tag}\n**Account Type:** ${user.bot ? 'Bot Application' : 'Member'}`,
    thumbnailUrl: avatarUrl,
    sections: [
      `**Created:** <t:${createdTs}:f> (<t:${createdTs}:R>)\n**Joined:** ${joinedTs ? `<t:${joinedTs}:f> (<t:${joinedTs}:R>)` : 'Not in server'}`,
      `**Highest Role:** ${highestRole}\n**Roles (${roleCount}):** ${topRoles || 'None'}`,
    ],
    footer: `User ID: ${user.id}`,
  });
}

async function buildUserLevelContainer(guildId, user) {
  const stats = await getUserLevel(guildId, user.id);
  const bar = buildProgressBar(stats.xpIntoLevel, stats.xpNeededForNext, 14);
  const pct = Math.min(100, Math.round((stats.xpIntoLevel / Math.max(1, stats.xpNeededForNext)) * 100));
  const rankLabel = stats.rank ? `#${stats.rank}` : 'Unranked';

  return buildContainer({
    color: COLORS.GOLD,
    header: `## 🏆 ${user.username} — Level & XP\n**Rank:** \`${rankLabel}\` • **Level:** \`${stats.level}\` • **Total XP:** \`${stats.xp.toLocaleString()}\``,
    thumbnailUrl: user.displayAvatarURL({ size: 256 }),
    sections: [
      `**Progress to Level ${stats.level + 1}** (\`${pct}%\`)\n\`${bar}\` ${stats.xpIntoLevel.toLocaleString()} / ${stats.xpNeededForNext.toLocaleString()} XP`,
      `**Daily Streak:** 🔥 ${stats.dailyStreak} day(s)\n**Messages Counted:** \`${stats.messagesCount.toLocaleString()}\``,
    ],
    footer: `User ID: ${user.id}`,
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
    header: `## 🎭 Roles — ${user.tag} (${roles ? roles.size : 0})`,
    sections: [list],
    footer: `User ID: ${user.id}`,
  });
}

async function buildUserMediaContainer(client, user) {
  const fetched = await client.users.fetch(user.id, { force: true });
  const bannerUrl = fetched.bannerURL({ size: 1024 });
  const avatarUrl = fetched.displayAvatarURL({ size: 1024 });

  return buildContainer({
    color: fetched.accentColor || COLORS.BRAND,
    header: `## 🖼️ ${fetched.tag} — Avatar & Banner`,
    thumbnailUrl: avatarUrl,
    mediaUrl: bannerUrl || avatarUrl,
    sections: [bannerUrl ? '**Avatar** (thumbnail) & **Profile Banner** (gallery)' : '**Avatar** (no custom profile banner set)'],
    footer: `User ID: ${fetched.id}`,
  });
}

async function buildUserPermissionsContainer(guild, user) {
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) {
    return buildContainer({
      color: COLORS.WARNING,
      header: `## 🔐 Permissions — ${user.tag}`,
      sections: ['This user is not currently a member of this server.'],
      footer: `User ID: ${user.id}`,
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
    ? `🚀 Boosting since <t:${Math.floor(member.premiumSinceTimestamp / 1000)}:R>`
    : 'Not boosting';

  return buildContainer({
    color: member.displayColor || COLORS.BRAND,
    header: `## 🔐 Permissions — ${member.displayName}\n**Highest Role:** ${highest} (\`${roleColor}\`)`,
    thumbnailUrl: user.displayAvatarURL({ size: 256 }),
    sections: [
      `**Key Permissions (${matched.length})**\n${matched.length > 0 ? matched.join(' • ') : 'Standard member permissions'}`,
      `**Server Boost:** ${boostText}`,
    ],
    footer: `User ID: ${user.id}`,
  });
}

async function buildUserWarningsContainer(guildId, user, viewerIsSelfOrMod) {
  if (!viewerIsSelfOrMod) {
    return buildContainer({
      color: COLORS.DANGER,
      header: `## ⚠️ Warnings — Restricted`,
      sections: ['Warning history is private. Only the member themselves or moderators (**Moderate Members**) can view it.'],
      footer: `User ID: ${user.id}`,
    });
  }

  const warnings = await getWarnings(guildId, user.id, 10);
  if (warnings.length === 0) {
    return buildContainer({
      color: COLORS.SUCCESS,
      header: `## ⚠️ Warnings — ${user.tag}`,
      sections: ['✨ Clean record! No active warnings found.'],
      footer: `User ID: ${user.id} • Private view`,
    });
  }

  const lines = warnings.map((w, idx) => {
    const ts = Math.floor(new Date(w.created_at).getTime() / 1000);
    return `**#${idx + 1}** (<t:${ts}:R>) — ${w.reason}\n> Moderator: <@${w.moderator_id}> • Case \`${w.id}\``;
  });

  return buildContainer({
    color: COLORS.WARNING,
    header: `## ⚠️ Warnings — ${user.tag} (${warnings.length})`,
    sections: [lines.join('\n').slice(0, 3800)],
    footer: `User ID: ${user.id} • Showing latest ${warnings.length} case(s)`,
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
        .setDescription('Pick what you want to inspect')
        .setRequired(true)
        .addChoices(
          { name: 'Info — Profile card', value: 'info' },
          { name: 'Rank — Level & XP progress', value: 'rank' },
          { name: 'Avatar — Full avatar', value: 'avatar' },
          { name: 'Banner — Profile banner', value: 'banner' }
        )
    )
    .addUserOption((opt) =>
      opt.setName('target').setDescription('Target member (defaults to you).')
    ),

  async execute(interaction) {
    const sub = interaction.options.getString('menu', true);
    const target = interaction.options.getUser('target') || interaction.user;

    if (sub === 'info') {
      const container = await buildUserProfileContainer(interaction.guild, target);
      const canViewWarnings =
        target.id === interaction.user.id ||
        Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers));
      await interaction.reply(
        v2Payload({ container, actionRows: [buildUserInspectMenu(target.id, { canViewWarnings })] })
      );
      return;
    }

    if (sub === 'rank') {
      const container = await buildUserLevelContainer(interaction.guildId, target);
      await interaction.reply(v2Payload({ container }));
      return;
    }

    if (sub === 'banner') {
      const fetched = await interaction.client.users.fetch(target.id, { force: true });
      const bannerUrl = fetched.bannerURL({ size: 1024 });
      const container = buildContainer({
        color: fetched.accentColor || COLORS.BRAND,
        header: `## 🖼️ ${fetched.username}'s Banner`,
        mediaUrl: bannerUrl || undefined,
        sections: bannerUrl ? [] : [`**${fetched.tag}** does not have a custom profile banner.`],
        footer: `Requested by ${interaction.user.tag}`,
      });
      await interaction.reply(v2Payload({ container, ephemeral: !bannerUrl }));
      return;
    }

    const avatarUrl = target.displayAvatarURL({ size: 1024 });
    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## 🖼️ ${target.username}'s Avatar`,
      mediaUrl: avatarUrl,
      footer: `Requested by ${interaction.user.tag}`,
    });
    await interaction.reply(v2Payload({ container }));
  },
};
