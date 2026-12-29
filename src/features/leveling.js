'use strict';

const { AttachmentBuilder, PermissionFlagsBits } = require('discord.js');
const { getLevelRoles } = require('../db/repository');
const { getCachedGuildSettings } = require('../social/cache');
const { generateLevelUpMessage } = require('../social/persona');
const { pickLevelRingHex, renderLevelUpCard } = require('./levelUpCard');

function getActiveXpBoost(settings, now = Date.now()) {
  const multiplier = Number(settings?.xp_boost_multiplier) || 1;
  const rawExp = settings?.xp_boost_expires_at;
  const expiresAt = rawExp ? new Date(rawExp) : null;
  const active = Boolean(
    multiplier > 1 &&
    expiresAt &&
    Number.isFinite(expiresAt.getTime()) &&
    expiresAt.getTime() > now
  );
  return {
    active,
    multiplier: active ? Math.min(5, Math.round(multiplier * 100) / 100) : 1,
    expiresAt: active ? expiresAt : null,
    label: active ? (settings?.xp_boost_label || null) : null,
  };
}

function getEffectiveXpMultiplier(settings, isWeekend = false, now = Date.now()) {
  const weekendMult = settings?.weekend_double_xp && isWeekend ? 2 : 1;
  const boost = getActiveXpBoost(settings, now);
  return Math.min(5, Math.round(weekendMult * (boost.active ? boost.multiplier : 1) * 100) / 100);
}

function calculateChatXp({
  content = '',
  hasAttachment = false,
  hasSticker = false,
  isWeekend = false,
  weekendDouble = false,
  multiplier = null,
  rng = Math.random,
} = {}) {
  const stripped = String(content || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/<a?:\w+:\d+>/g, ' ')
    .replace(/<[@#][!&]?\d+>/g, ' ');
  const collapsed = stripped
    .replace(/(.)\1{2,}/gu, '$1$1')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanLen = collapsed.length;
  const words = collapsed ? collapsed.split(' ').filter((w) => w.length >= 2) : [];
  const uniqueWords = new Set(words.map((w) => w.toLowerCase())).size;

  let xp;
  if (cleanLen < 5 && !hasAttachment && !hasSticker) {
    // Tier 1: short pings ("p", "ok", single emoji)
    xp = 10 + Math.floor(rng() * 6); // 10-15 XP
  } else {
    // Tier 2: normal chat message or attachment/sticker
    xp = 25 + Math.floor(rng() * 16); // 25-40 XP
    // Tier 3: thoughtful longer message with diverse words (anti-spam gated)
    if ((cleanLen >= 60 || uniqueWords >= 10) && uniqueWords >= 6) {
      const bonus = Math.min(15, 5 + Math.floor(((uniqueWords - 6) / 12) * 10));
      xp += bonus; // 30-55 XP total
    }
  }

  const parsedMult = Number(multiplier);
  if (Number.isFinite(parsedMult) && parsedMult > 0) {
    return Math.max(1, Math.round(xp * Math.min(5, parsedMult)));
  }
  if (weekendDouble && isWeekend) xp *= 2;
  return xp;
}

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

  const content = generateLevelUpMessage(
    `<@${user.id}>`,
    level,
    unlockedRoles,
    targetChannel.id
  );

  if (cardBuf) {
    await targetChannel.send({
      content,
      files: [new AttachmentBuilder(cardBuf, { name: 'level-up.png' })],
      allowedMentions: { parse: [], users: [user.id] },
    }).catch(() => {});
    return { sent: true, channelId: targetChannel.id };
  }

  await targetChannel.send({
    content,
    allowedMentions: { parse: [], users: [user.id] },
  }).catch(() => {});
  return { sent: true, channelId: targetChannel.id };
}

module.exports = {
  calculateChatXp,
  getActiveXpBoost,
  getEffectiveXpMultiplier,
  syncMemberLevelRoles,
  sendLevelUpAnnouncement,
};
