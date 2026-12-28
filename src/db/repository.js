'use strict';

const { query } = require('./pool');

/**
 * XP required to advance from `level` to `level + 1`.
 */
function xpForLevel(level) {
  const safeLevel = Math.max(0, Math.floor(Number(level) || 0));
  return 5 * safeLevel * safeLevel + 50 * safeLevel + 100;
}

/**
 * Derive current level and in-level progress from cumulative total XP.
 */
function calculateLevelFromXp(totalXp) {
  let remaining = Math.max(0, Math.floor(Number(totalXp) || 0));
  let level = 0;

  while (remaining >= xpForLevel(level)) {
    remaining -= xpForLevel(level);
    level += 1;
  }

  return {
    level,
    xpIntoLevel: remaining,
    xpNeededForNext: xpForLevel(level),
  };
}

async function addWarning(guildId, userId, moderatorId, reason) {
  const res = await query(
    `INSERT INTO discord_bot.warnings (guild_id, user_id, moderator_id, reason)
     VALUES ($1, $2, $3, $4)
     RETURNING id, guild_id, user_id, moderator_id, reason, created_at`,
    [guildId, userId, moderatorId, reason.slice(0, 500)]
  );
  return res.rows[0];
}

async function getWarnings(guildId, userId, limit = 15) {
  const res = await query(
    `SELECT id, moderator_id, reason, created_at
     FROM discord_bot.warnings
     WHERE guild_id = $1 AND user_id = $2
     ORDER BY created_at DESC
     LIMIT $3`,
    [guildId, userId, Math.min(Math.max(limit, 1), 50)]
  );
  return res.rows;
}

async function clearWarnings(guildId, userId) {
  const res = await query(
    `DELETE FROM discord_bot.warnings
     WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );
  return res.rowCount || 0;
}

async function setWelcomeChannel(guildId, channelId, message = null) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, welcome_channel_id, welcome_message, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       welcome_channel_id = EXCLUDED.welcome_channel_id,
       welcome_message = COALESCE(EXCLUDED.welcome_message, discord_bot.guild_settings.welcome_message),
       updated_at = NOW()
     RETURNING guild_id, welcome_channel_id, welcome_message, updated_at`,
    [guildId, channelId, message ? message.slice(0, 500) : null]
  );
  return res.rows[0];
}

async function getGuildSettings(guildId) {
  const res = await query(
    `SELECT guild_id, welcome_channel_id, welcome_message, audit_log_channel_id, auto_role_id, chatter_enabled, ambient_chatter_enabled, temp_vc_channel_id, temp_vc_category_id, command_prefix, updated_at
     FROM discord_bot.guild_settings
     WHERE guild_id = $1`,
    [guildId]
  );
  return res.rows[0] || null;
}

async function setCommandPrefix(guildId, prefix) {
  const clean = String(prefix || '').trim();
  if (clean.length < 1 || clean.length > 5 || /\s/.test(clean)) {
    throw new Error('Prefix must be 1-5 characters with no spaces.');
  }
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, command_prefix, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       command_prefix = EXCLUDED.command_prefix,
       updated_at = NOW()
     RETURNING guild_id, command_prefix, updated_at`,
    [guildId, clean]
  );
  return res.rows[0];
}

async function getWelcomeSettings(guildId) {
  return getGuildSettings(guildId);
}

async function setAuditLogChannel(guildId, channelId) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, audit_log_channel_id, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       audit_log_channel_id = EXCLUDED.audit_log_channel_id,
       updated_at = NOW()
     RETURNING guild_id, audit_log_channel_id, updated_at`,
    [guildId, channelId]
  );
  return res.rows[0];
}

async function disableAuditLogChannel(guildId) {
  const res = await query(
    `UPDATE discord_bot.guild_settings
     SET audit_log_channel_id = NULL, updated_at = NOW()
     WHERE guild_id = $1`,
    [guildId]
  );
  return (res.rowCount || 0) > 0;
}

async function setAutoRole(guildId, roleId) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, auto_role_id, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       auto_role_id = EXCLUDED.auto_role_id,
       updated_at = NOW()
     RETURNING guild_id, auto_role_id, updated_at`,
    [guildId, roleId]
  );
  return res.rows[0];
}

async function disableAutoRole(guildId) {
  const res = await query(
    `UPDATE discord_bot.guild_settings
     SET auto_role_id = NULL, updated_at = NOW()
     WHERE guild_id = $1`,
    [guildId]
  );
  return (res.rowCount || 0) > 0;
}

async function setLevelRole(guildId, level, roleId) {
  const res = await query(
    `INSERT INTO discord_bot.level_roles (guild_id, level, role_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (guild_id, level) DO UPDATE SET
       role_id = EXCLUDED.role_id
     RETURNING guild_id, level, role_id`,
    [guildId, Math.max(1, Math.floor(level)), roleId]
  );
  return res.rows[0];
}

async function removeLevelRole(guildId, level) {
  const res = await query(
    `DELETE FROM discord_bot.level_roles
     WHERE guild_id = $1 AND level = $2`,
    [guildId, Math.max(1, Math.floor(level))]
  );
  return (res.rowCount || 0) > 0;
}

async function getLevelRoles(guildId) {
  const res = await query(
    `SELECT level, role_id
     FROM discord_bot.level_roles
     WHERE guild_id = $1
     ORDER BY level ASC`,
    [guildId]
  );
  return res.rows.map((row) => ({ level: Number(row.level), roleId: row.role_id }));
}

async function getEarnedLevelRoles(guildId, level) {
  const res = await query(
    `SELECT level, role_id
     FROM discord_bot.level_roles
     WHERE guild_id = $1 AND level <= $2
     ORDER BY level ASC`,
    [guildId, Math.max(0, Math.floor(level))]
  );
  return res.rows.map((row) => ({ level: Number(row.level), roleId: row.role_id }));
}

async function addXpIgnoredChannel(guildId, channelId) {
  await query(
    `INSERT INTO discord_bot.xp_ignored_channels (guild_id, channel_id)
     VALUES ($1, $2)
     ON CONFLICT (guild_id, channel_id) DO NOTHING`,
    [guildId, channelId]
  );
}

async function removeXpIgnoredChannel(guildId, channelId) {
  const res = await query(
    `DELETE FROM discord_bot.xp_ignored_channels
     WHERE guild_id = $1 AND channel_id = $2`,
    [guildId, channelId]
  );
  return (res.rowCount || 0) > 0;
}

async function isXpChannelIgnored(guildId, channelId) {
  const res = await query(
    `SELECT 1 FROM discord_bot.xp_ignored_channels
     WHERE guild_id = $1 AND channel_id = $2`,
    [guildId, channelId]
  );
  return (res.rowCount || 0) > 0;
}

async function getXpIgnoredChannels(guildId) {
  const res = await query(
    `SELECT channel_id
     FROM discord_bot.xp_ignored_channels
     WHERE guild_id = $1
     ORDER BY channel_id ASC`,
    [guildId]
  );
  return res.rows.map((row) => row.channel_id);
}

async function setChatterEnabled(guildId, enabled) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, chatter_enabled, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       chatter_enabled = EXCLUDED.chatter_enabled,
       updated_at = NOW()
     RETURNING guild_id, chatter_enabled`,
    [guildId, Boolean(enabled)]
  );
  return res.rows[0];
}

async function setAmbientChatterEnabled(guildId, enabled) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, ambient_chatter_enabled, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       ambient_chatter_enabled = EXCLUDED.ambient_chatter_enabled,
       updated_at = NOW()
     RETURNING guild_id, ambient_chatter_enabled`,
    [guildId, Boolean(enabled)]
  );
  return res.rows[0];
}

async function addCustomReply(guildId, triggerText, replyText, createdBy, imageUrl = null) {
  const normalized = String(triggerText).trim().toLowerCase().slice(0, 80);
  if (!normalized) {
    throw new Error('Trigger text cannot be empty.');
  }

  const countRes = await query(
    `SELECT COUNT(*)::int AS cnt FROM discord_bot.custom_replies WHERE guild_id = $1`,
    [guildId]
  );
  const existsRes = await query(
    `SELECT 1 FROM discord_bot.custom_replies WHERE guild_id = $1 AND trigger_text = $2`,
    [guildId, normalized]
  );
  if (!existsRes.rows[0] && countRes.rows[0].cnt >= 50) {
    throw new Error('Maximum of 50 custom triggers per server reached.');
  }

  const cleanImage = imageUrl && /^https?:\/\//i.test(String(imageUrl).trim())
    ? String(imageUrl).trim().slice(0, 500)
    : null;

  const res = await query(
    `INSERT INTO discord_bot.custom_replies (guild_id, trigger_text, reply_text, image_url, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (guild_id, trigger_text) DO UPDATE SET
       reply_text = EXCLUDED.reply_text,
       image_url = EXCLUDED.image_url,
       created_by = EXCLUDED.created_by,
       created_at = NOW()
     RETURNING trigger_text, reply_text, image_url`,
    [guildId, normalized, String(replyText).trim().slice(0, 500), cleanImage, createdBy]
  );
  return res.rows[0];
}

async function removeCustomReply(guildId, triggerText) {
  const normalized = String(triggerText).trim().toLowerCase().slice(0, 80);
  const res = await query(
    `DELETE FROM discord_bot.custom_replies WHERE guild_id = $1 AND trigger_text = $2`,
    [guildId, normalized]
  );
  return (res.rowCount || 0) > 0;
}

async function getCustomReplies(guildId) {
  const res = await query(
    `SELECT trigger_text, reply_text, image_url, created_by, created_at
     FROM discord_bot.custom_replies
     WHERE guild_id = $1
     ORDER BY trigger_text ASC`,
    [guildId]
  );
  return res.rows;
}

async function getWarningCount(guildId, userId) {
  const res = await query(
    `SELECT COUNT(*)::int AS cnt FROM discord_bot.warnings WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );
  return res.rows[0]?.cnt || 0;
}

async function getAfkStatus(guildId, userId) {
  const res = await query(
    `SELECT user_id, reason, set_at FROM discord_bot.afk_users WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );
  return res.rows[0] || null;
}

async function disableWelcomeChannel(guildId) {
  const res = await query(
    `UPDATE discord_bot.guild_settings
     SET welcome_channel_id = NULL, updated_at = NOW()
     WHERE guild_id = $1`,
    [guildId]
  );
  return (res.rowCount || 0) > 0;
}

async function addXp(guildId, userId, deltaXp) {
  const upsert = await query(
    `INSERT INTO discord_bot.user_levels (guild_id, user_id, xp, level, messages_count, updated_at)
     VALUES ($1, $2, $3, 0, 1, NOW())
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       xp = discord_bot.user_levels.xp + EXCLUDED.xp,
       messages_count = discord_bot.user_levels.messages_count + 1,
       updated_at = NOW()
     RETURNING xp, level`,
    [guildId, userId, Math.max(1, Math.floor(deltaXp))]
  );

  const row = upsert.rows[0];
  const previousLevel = Number(row.level);
  const totalXp = Number(row.xp);
  const derived = calculateLevelFromXp(totalXp);

  if (derived.level > previousLevel) {
    await query(
      `UPDATE discord_bot.user_levels
       SET level = $3, updated_at = NOW()
       WHERE guild_id = $1 AND user_id = $2`,
      [guildId, userId, derived.level]
    );
  }

  return {
    xp: totalXp,
    level: derived.level,
    previousLevel,
    leveledUp: derived.level > previousLevel,
    xpIntoLevel: derived.xpIntoLevel,
    xpNeededForNext: derived.xpNeededForNext,
  };
}

async function getUserLevel(guildId, userId) {
  const res = await query(
    `WITH ranked AS (
       SELECT
         user_id,
         xp,
         level,
         messages_count,
         daily_streak,
         RANK() OVER (ORDER BY xp DESC) AS rank
       FROM discord_bot.user_levels
       WHERE guild_id = $1
     )
     SELECT user_id, xp, level, messages_count, daily_streak, rank
     FROM ranked
     WHERE user_id = $2`,
    [guildId, userId]
  );

  if (!res.rows[0]) {
    return {
      userId,
      xp: 0,
      level: 0,
      messagesCount: 0,
      dailyStreak: 0,
      rank: null,
      xpIntoLevel: 0,
      xpNeededForNext: xpForLevel(0),
    };
  }

  const row = res.rows[0];
  const totalXp = Number(row.xp);
  const derived = calculateLevelFromXp(totalXp);

  return {
    userId: row.user_id,
    xp: totalXp,
    level: derived.level,
    messagesCount: Number(row.messages_count),
    dailyStreak: Number(row.daily_streak) || 0,
    rank: Number(row.rank),
    xpIntoLevel: derived.xpIntoLevel,
    xpNeededForNext: derived.xpNeededForNext,
  };
}

async function getLeaderboard(guildId, limit = 10) {
  const res = await query(
    `SELECT user_id, xp, level, messages_count
     FROM discord_bot.user_levels
     WHERE guild_id = $1
     ORDER BY xp DESC
     LIMIT $2`,
    [guildId, Math.min(Math.max(limit, 1), 25)]
  );

  return res.rows.map((row, index) => ({
    rank: index + 1,
    userId: row.user_id,
    xp: Number(row.xp),
    level: Number(row.level),
    messagesCount: Number(row.messages_count),
  }));
}

function calculateDailyReward(nextStreak) {
  const capped = Math.min(Math.max(1, Math.floor(Number(nextStreak) || 1)), 7);
  return 100 + capped * 25;
}

const DAILY_COOLDOWN_MS = 20 * 60 * 60 * 1000;
const DAILY_STREAK_GRACE_MS = 48 * 60 * 60 * 1000;

async function claimDailyXp(guildId, userId) {
  const existingRes = await query(
    `SELECT xp, level, daily_streak, last_daily_at
     FROM discord_bot.user_levels
     WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );

  const now = Date.now();
  const row = existingRes.rows[0];
  let nextStreak = 1;

  if (row?.last_daily_at) {
    const lastTs = new Date(row.last_daily_at).getTime();
    const elapsed = now - lastTs;
    if (elapsed < DAILY_COOLDOWN_MS) {
      return {
        claimed: false,
        nextClaimAt: new Date(lastTs + DAILY_COOLDOWN_MS),
        streak: Number(row.daily_streak) || 0,
      };
    }
    if (elapsed <= DAILY_STREAK_GRACE_MS) {
      nextStreak = (Number(row.daily_streak) || 0) + 1;
    }
  }

  const rewardXp = calculateDailyReward(nextStreak);
  const previousLevel = row ? Number(row.level) : 0;
  const totalXp = (row ? Number(row.xp) : 0) + rewardXp;
  const derived = calculateLevelFromXp(totalXp);

  await query(
    `INSERT INTO discord_bot.user_levels (guild_id, user_id, xp, level, daily_streak, last_daily_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       xp = $3,
       level = $4,
       daily_streak = $5,
       last_daily_at = NOW(),
       updated_at = NOW()`,
    [guildId, userId, totalXp, derived.level, nextStreak]
  );

  return {
    claimed: true,
    rewardXp,
    streak: nextStreak,
    xp: totalXp,
    level: derived.level,
    previousLevel,
    leveledUp: derived.level > previousLevel,
  };
}

async function setAfk(guildId, userId, reason = 'AFK') {
  const safeReason = String(reason || 'AFK').trim().slice(0, 200) || 'AFK';
  const res = await query(
    `INSERT INTO discord_bot.afk_users (guild_id, user_id, reason, set_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       reason = EXCLUDED.reason,
       set_at = NOW()
     RETURNING guild_id, user_id, reason, set_at`,
    [guildId, userId, safeReason]
  );
  return res.rows[0];
}

async function clearAfk(guildId, userId) {
  const res = await query(
    `DELETE FROM discord_bot.afk_users
     WHERE guild_id = $1 AND user_id = $2
     RETURNING guild_id, user_id, reason, set_at`,
    [guildId, userId]
  );
  return res.rows[0] || null;
}

async function getAfkUsers(guildId, userIds) {
  if (!Array.isArray(userIds) || userIds.length === 0) return [];
  const res = await query(
    `SELECT user_id, reason, set_at
     FROM discord_bot.afk_users
     WHERE guild_id = $1 AND user_id = ANY($2::varchar[])`,
    [guildId, userIds]
  );
  return res.rows;
}

async function setTempVcConfig(guildId, channelId, categoryId = null) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, temp_vc_channel_id, temp_vc_category_id, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       temp_vc_channel_id = EXCLUDED.temp_vc_channel_id,
       temp_vc_category_id = EXCLUDED.temp_vc_category_id,
       updated_at = NOW()
     RETURNING guild_id, temp_vc_channel_id, temp_vc_category_id`,
    [guildId, channelId, categoryId]
  );
  return res.rows[0];
}

async function disableTempVc(guildId) {
  const res = await query(
    `UPDATE discord_bot.guild_settings
     SET temp_vc_channel_id = NULL, temp_vc_category_id = NULL, updated_at = NOW()
     WHERE guild_id = $1`,
    [guildId]
  );
  return (res.rowCount || 0) > 0;
}

async function registerTempVc(channelId, guildId, ownerId) {
  await query(
    `INSERT INTO discord_bot.temp_voice_channels (channel_id, guild_id, owner_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (channel_id) DO NOTHING`,
    [channelId, guildId, ownerId]
  );
}

async function getTempVc(channelId) {
  const res = await query(
    `SELECT channel_id, guild_id, owner_id, created_at
     FROM discord_bot.temp_voice_channels
     WHERE channel_id = $1`,
    [channelId]
  );
  return res.rows[0] || null;
}

async function deleteTempVcRecord(channelId) {
  await query(
    `DELETE FROM discord_bot.temp_voice_channels WHERE channel_id = $1`,
    [channelId]
  );
}

async function createPoll({ messageId, guildId, channelId, question, options, createdBy }) {
  const res = await query(
    `INSERT INTO discord_bot.polls (message_id, guild_id, channel_id, question, options, votes, created_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, '{}'::jsonb, $6)
     RETURNING message_id, guild_id, channel_id, question, options, votes, created_by, created_at`,
    [messageId, guildId, channelId, question, JSON.stringify(options), createdBy]
  );
  return res.rows[0];
}

async function togglePollVote(messageId, userId, optionIndex) {
  const existing = await query(
    `SELECT message_id, guild_id, channel_id, question, options, votes, created_by, created_at
     FROM discord_bot.polls
     WHERE message_id = $1`,
    [messageId]
  );
  const poll = existing.rows[0];
  if (!poll) return null;

  const votes = { ...(poll.votes || {}) };
  if (votes[userId] === optionIndex) {
    delete votes[userId];
  } else {
    votes[userId] = optionIndex;
  }

  const updated = await query(
    `UPDATE discord_bot.polls
     SET votes = $2::jsonb
     WHERE message_id = $1
     RETURNING message_id, guild_id, channel_id, question, options, votes, created_by, created_at`,
    [messageId, JSON.stringify(votes)]
  );
  return updated.rows[0];
}

async function createGiveaway({ messageId, guildId, channelId, prize, winnerCount, hostId, endsAt }) {
  const res = await query(
    `INSERT INTO discord_bot.giveaways (message_id, guild_id, channel_id, prize, winner_count, host_id, ends_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [messageId, guildId, channelId, prize, winnerCount, hostId, endsAt]
  );
  return res.rows[0];
}

async function getGiveaway(messageId) {
  const res = await query(
    `SELECT * FROM discord_bot.giveaways WHERE message_id = $1`,
    [messageId]
  );
  return res.rows[0] || null;
}

async function toggleGiveawayEntry(messageId, userId) {
  const giveaway = await getGiveaway(messageId);
  if (!giveaway || giveaway.ended) return null;

  const entries = Array.isArray(giveaway.entries) ? [...giveaway.entries] : [];
  const idx = entries.indexOf(userId);
  let joined = false;
  if (idx >= 0) {
    entries.splice(idx, 1);
  } else {
    entries.push(userId);
    joined = true;
  }

  const updated = await query(
    `UPDATE discord_bot.giveaways
     SET entries = $2::jsonb
     WHERE message_id = $1
     RETURNING *`,
    [messageId, JSON.stringify(entries)]
  );
  return { giveaway: updated.rows[0], joined };
}

async function getDueGiveaways() {
  const res = await query(
    `SELECT * FROM discord_bot.giveaways
     WHERE ended = FALSE AND ends_at <= NOW()
     ORDER BY ends_at ASC`
  );
  return res.rows;
}

async function finishGiveaway(messageId, winners) {
  const res = await query(
    `UPDATE discord_bot.giveaways
     SET ended = TRUE, winners = $2::jsonb
     WHERE message_id = $1
     RETURNING *`,
    [messageId, JSON.stringify(winners)]
  );
  return res.rows[0] || null;
}

module.exports = {
  xpForLevel,
  calculateLevelFromXp,
  calculateDailyReward,
  addWarning,
  getWarnings,
  getWarningCount,
  clearWarnings,
  getGuildSettings,
  setCommandPrefix,
  setWelcomeChannel,
  getWelcomeSettings,
  disableWelcomeChannel,
  setAuditLogChannel,
  disableAuditLogChannel,
  setAutoRole,
  disableAutoRole,
  setLevelRole,
  removeLevelRole,
  getLevelRoles,
  getEarnedLevelRoles,
  addXpIgnoredChannel,
  removeXpIgnoredChannel,
  isXpChannelIgnored,
  getXpIgnoredChannels,
  setChatterEnabled,
  setAmbientChatterEnabled,
  addCustomReply,
  removeCustomReply,
  getCustomReplies,
  addXp,
  claimDailyXp,
  setAfk,
  clearAfk,
  getAfkStatus,
  getAfkUsers,
  setTempVcConfig,
  disableTempVc,
  registerTempVc,
  getTempVc,
  deleteTempVcRecord,
  createPoll,
  togglePollVote,
  createGiveaway,
  getGiveaway,
  toggleGiveawayEntry,
  getDueGiveaways,
  finishGiveaway,
  getUserLevel,
  getLeaderboard,
};
