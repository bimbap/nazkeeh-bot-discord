'use strict';

const { AttachmentBuilder, PermissionFlagsBits } = require('discord.js');
const {
  adjustUserXp,
  clearXpBoost,
  getLevelRoles,
  resetUserDaily,
  setUserXp,
  setXpBoost,
} = require('../db/repository');
const { logModAction } = require('./auditLog');
const { getCachedGuildSettings, invalidateChatterCache } = require('../social/cache');
const { generateLevelUpMessage } = require('../social/persona');
const { pickLevelRingHex, renderLevelUpCard } = require('./levelUpCard');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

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

async function executeModXpChange({
  guild,
  targetUser,
  mode,
  amount = 0,
  reason = 'Moderator XP adjustment',
  actorTag = 'Staff',
  actorDisplay = 'Staff',
  fallbackChannel = null,
}) {
  const safeMode = ['add', 'remove', 'set', 'reset'].includes(mode) ? mode : 'add';
  const safeAmount = safeMode === 'reset' ? 0 : Math.floor(Number(amount) || 0);
  const safeReason = String(reason || 'Moderator XP adjustment').slice(0, 300);

  let res;
  let actionLabel = 'XP Updated';
  let color = COLORS.BRAND;
  if (safeMode === 'add') {
    res = await adjustUserXp(guild.id, targetUser.id, safeAmount);
    actionLabel = 'XP Add';
    color = COLORS.SUCCESS;
  } else if (safeMode === 'remove') {
    res = await adjustUserXp(guild.id, targetUser.id, -safeAmount);
    actionLabel = 'XP Remove';
    color = COLORS.WARNING;
  } else if (safeMode === 'set') {
    res = await setUserXp(guild.id, targetUser.id, safeAmount);
    actionLabel = 'XP Set';
  } else {
    res = await setUserXp(guild.id, targetUser.id, 0);
    actionLabel = 'XP Reset';
    color = COLORS.DANGER;
  }

  const member = await guild.members.fetch(targetUser.id).catch(() => null);
  const { added: unlockedRoles, removed: removedRoles } = member
    ? await syncMemberLevelRoles(guild, member, res.level, {
      revokeAbove: safeMode !== 'add' || res.level < res.prevLevel,
      reason: `XP adjusted by ${actorTag}`,
    })
    : { added: [], removed: [] };

  if (res.level > res.prevLevel) {
    await sendLevelUpAnnouncement({
      guild,
      user: targetUser,
      member,
      level: res.level,
      fallbackChannel,
      unlockedRoles,
    });
  }

  const sign = res.delta >= 0 ? `+${res.delta.toLocaleString()}` : res.delta.toLocaleString();
  const roleLine = [
    unlockedRoles.length > 0 ? `\n**Roles Unlocked:** ${unlockedRoles.join(', ')}` : '',
    removedRoles.length > 0 ? `\n**Roles Removed:** ${removedRoles.join(', ')}` : '',
  ].join('');
  const roleDetailParts = [];
  if (unlockedRoles.length > 0) roleDetailParts.push(`+${unlockedRoles.length} role`);
  if (removedRoles.length > 0) roleDetailParts.push(`-${removedRoles.length} role`);
  const roleDetail = roleDetailParts.length > 0 ? ` · ${roleDetailParts.join(', ')}` : '';
  const detail = `${res.prevXp.toLocaleString()} → ${res.xp.toLocaleString()} XP (Lv ${res.prevLevel} → ${res.level})${roleDetail}`;
  const body = `**Member:** <@${targetUser.id}> (\`${targetUser.id}\`)\n**XP:** \`${res.prevXp.toLocaleString()}\` → \`${res.xp.toLocaleString()}\` (\`${sign}\`)\n**Level:** \`${res.prevLevel}\` → \`${res.level}\`${roleLine}\n**Reason:** ${safeReason}`;

  void logModAction(guild, {
    action: actionLabel,
    moderator: actorDisplay,
    target: `${targetUser.tag} (\`${targetUser.id}\`)`,
    targetUser,
    detail,
    reason: safeReason,
    color,
  });

  return {
    res,
    unlockedRoles,
    removedRoles,
    actionLabel,
    color,
    sign,
    roleLine,
    detail,
    body,
  };
}

async function executeXpBoostChange({
  guild,
  mode,
  multiplier = 2,
  durationMs = 3600_000,
  label = null,
  announceChannel = null,
  sourceChannelId = null,
  actorTag = 'Staff',
  actorDisplay = 'Staff',
}) {
  if (mode === 'stop') {
    await clearXpBoost(guild.id);
    invalidateChatterCache(guild.id);
    void logModAction(guild, {
      action: 'XP Boost Stop',
      moderator: actorDisplay,
      target: 'Server-wide',
      detail: 'Reset to 1x',
      reason: 'Moderator stopped XP boost event',
      color: COLORS.WARNING,
    });
    return {
      mode: 'stop',
      actionLabel: 'XP Boost Event Stopped',
      color: COLORS.WARNING,
      body: 'Server XP multiplier has been reset back to normal (`1x`).',
      announcedChannelId: null,
      expiresAt: null,
    };
  }

  const safeMult = Math.min(5, Math.max(1.5, Number(multiplier) || 2));
  const safeLabel = label ? String(label).trim().slice(0, 80) : null;
  const expiresAt = new Date(Date.now() + durationMs);
  await setXpBoost(guild.id, { multiplier: safeMult, expiresAt, label: safeLabel });
  invalidateChatterCache(guild.id);

  const expTs = Math.floor(expiresAt.getTime() / 1000);
  const eventBody = `**Multiplier:** \`${safeMult}x\`${safeLabel ? `\n**Event:** ${safeLabel}` : ''}\n**Ends:** <t:${expTs}:F> (<t:${expTs}:R>)`;
  let announcedChannelId = null;

  if (announceChannel && announceChannel.isTextBased?.() && announceChannel.id !== sourceChannelId) {
    const announceContainer = buildContainer({
      color: COLORS.GOLD,
      header: '## XP Boost Event Active',
      sections: [eventBody],
      footer: `Started by ${actorTag}`,
    });
    await announceChannel
      .send({ ...v2Payload({ container: announceContainer }), allowedMentions: { parse: [] } })
      .catch(() => {});
    announcedChannelId = announceChannel.id;
  }

  void logModAction(guild, {
    action: 'XP Boost Start',
    moderator: actorDisplay,
    target: 'Server-wide',
    detail: `${safeMult}x · ends <t:${expTs}:R>${safeLabel ? ` (${safeLabel})` : ''}`,
    reason: safeLabel || 'Event XP boost',
    color: COLORS.GOLD,
  });

  return {
    mode: 'start',
    actionLabel: 'XP Boost Event Active',
    color: COLORS.GOLD,
    body: announcedChannelId ? `${eventBody}\n**Announced:** <#${announcedChannelId}>` : eventBody,
    announcedChannelId,
    expiresAt,
  };
}

async function executeDailyReset({
  guild,
  targetUser,
  resetStreak = false,
  reason = 'Moderator daily reset',
  actorDisplay = 'Staff',
}) {
  const safeResetStreak = Boolean(resetStreak);
  const safeReason = String(reason || 'Moderator daily reset').slice(0, 300);
  const res = await resetUserDaily(guild.id, targetUser.id, { resetStreak: safeResetStreak });
  const streakLine = safeResetStreak
    ? `\`${res.prevStreak}d\` → \`0d\` (streak reset)`
    : `\`${res.prevStreak}d\` preserved`;
  const detail = safeResetStreak
    ? `Cooldown cleared & streak ${res.prevStreak}d → 0d`
    : `Cooldown cleared (streak ${res.prevStreak}d kept)`;
  const body = `**Member:** <@${targetUser.id}> (\`${targetUser.id}\`)\n**Cooldown:** Cleared (can claim now)\n**Streak:** ${streakLine}\n**Reason:** ${safeReason}`;

  void logModAction(guild, {
    action: 'Daily Reset',
    moderator: actorDisplay,
    target: `${targetUser.tag} (\`${targetUser.id}\`)`,
    targetUser,
    detail,
    reason: safeReason,
    color: COLORS.BRAND,
  });

  return { res, streakLine, detail, body };
}

module.exports = {
  calculateChatXp,
  getActiveXpBoost,
  getEffectiveXpMultiplier,
  syncMemberLevelRoles,
  sendLevelUpAnnouncement,
  executeModXpChange,
  executeXpBoostChange,
  executeDailyReset,
};
