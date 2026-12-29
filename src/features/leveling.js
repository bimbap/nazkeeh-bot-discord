'use strict';

const { AttachmentBuilder, PermissionFlagsBits } = require('discord.js');
const { getLevelRoles } = require('../db/repository');
const { getCachedGuildSettings } = require('../social/cache');
const { generateLevelUpMessage } = require('../social/persona');
const { pickLevelRingHex, renderLevelUpCard } = require('./levelUpCard');

function canManageRole(guild, role) {
  if (!role || role.managed || role.id === guild.id) return false;
  const botMember = guild.members?.me;
  if (botMember && role.position >= botMember.roles.highest.position) return false;
  return true;
}

async function syncMemberLevelRoles(guild, member, newLevel, { revokeAbove = false, reason = 'Level updated' } = {}) {
  const added = [];
  const removed = [];
  if (!guild || !member) return { added, removed };

  const rewards = await getLevelRoles(guild.id).catch(() => []);
  if (rewards.length === 0) return { added, removed };

  const safeLevel = Math.max(0, Math.floor(Number(newLevel) || 0));
  for (const reward of rewards) {
    const role = guild.roles.cache.get(reward.roleId);
    if (!canManageRole(guild, role)) continue;

    const hasRole = member.roles.cache.has(role.id);
    if (reward.level <= safeLevel && !hasRole) {
      await member.roles.add(role, reason).catch((err) => {
        console.error('[leveling] Failed to assign level role:', err.message);
      });
      added.push(`<@&${role.id}>`);
    } else if (revokeAbove && reward.level > safeLevel && hasRole) {
      await member.roles.remove(role, reason).catch((err) => {
        console.error('[leveling] Failed to remove level role:', err.message);
      });
      removed.push(`<@&${role.id}>`);
    }
  }

  return { added, removed };
}

function isSendableTextChannel(channel, guild) {
  if (!channel || !channel.isTextBased?.()) return false;
  const perms = channel.permissionsFor?.(guild.members?.me);
  if (!perms) return true;
  return perms.has(PermissionFlagsBits.ViewChannel) && perms.has(PermissionFlagsBits.SendMessages);
}

async function sendLevelUpAnnouncement({
  guild,
  user,
  member = null,
  level,
  fallbackChannel = null,
  settings = null,
  unlockedRoles = [],
}) {
  if (!guild || !user) return { sent: false, channelId: null };

  const guildSettings = settings || await getCachedGuildSettings(guild.id).catch(() => null);
  let targetChannel = null;

  const configuredId = guildSettings?.level_up_channel_id;
  if (configuredId) {
    const candidate = guild.channels.cache.get(configuredId)
      || await guild.channels.fetch(configuredId).catch(() => null);
    if (isSendableTextChannel(candidate, guild)) {
      targetChannel = candidate;
    }
  }

  if (!targetChannel && isSendableTextChannel(fallbackChannel, guild)) {
    targetChannel = fallbackChannel;
  }

  if (!targetChannel && isSendableTextChannel(guild.systemChannel, guild)) {
    targetChannel = guild.systemChannel;
  }

  if (!targetChannel) return { sent: false, channelId: null };

  const perms = targetChannel.permissionsFor?.(guild.members?.me);
  const canAttach = perms ? perms.has(PermissionFlagsBits.AttachFiles) : true;
  const accentHex = pickLevelRingHex({
    roleHex: member?.displayHexColor,
    userId: user.id,
    level,
  });

  const cardBuf = canAttach
    ? await renderLevelUpCard({
      avatarUrl: user.displayAvatarURL({ extension: 'png', size: 128 }),
      level,
      accentHex,
    }).catch(() => null)
    : null;

  if (cardBuf) {
    const roleSuffix = unlockedRoles.length > 0 ? ` Unlocked ${unlockedRoles.join(', ')}` : '';
    const isDedicated = Boolean(fallbackChannel && targetChannel.id !== fallbackChannel.id);
    const content = isDedicated
      ? `<@${user.id}> just advanced to level **${level}**!${roleSuffix}`
      : `**${user.username}** just advanced to level **${level}**!${roleSuffix}`;

    await targetChannel.send({
      content,
      files: [new AttachmentBuilder(cardBuf, { name: 'level-up.png' })],
      allowedMentions: { parse: [], users: [user.id] },
    }).catch(() => {});
    return { sent: true, channelId: targetChannel.id };
  }

  const announcement = generateLevelUpMessage(
    `<@${user.id}>`,
    level,
    unlockedRoles,
    targetChannel.id
  );
  await targetChannel.send({
    content: announcement,
    allowedMentions: { parse: [], users: [user.id] },
  }).catch(() => {});
  return { sent: true, channelId: targetChannel.id };
}

module.exports = {
  syncMemberLevelRoles,
  sendLevelUpAnnouncement,
};
