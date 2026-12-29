'use strict';

const { query } = require('./pool');

const DAILY_STREAK_REWARDS = [150, 190, 235, 285, 340, 400, 470, 545, 625, 750];
const DAILY_COOLDOWN_MS = 20 * 60 * 60 * 1000;
const DAILY_STREAK_GRACE_MS = 48 * 60 * 60 * 1000;

/**
 * XP required to advance from `level` to `level + 1`.
 */
function xpForLevel(level) {
  const safeLevel = Math.max(0, Math.floor(Number(level) || 0));
  return 3 * safeLevel * safeLevel + 35 * safeLevel + 80;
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

function calculateDailyReward(nextStreak) {
  const capped = Math.min(Math.max(1, Math.floor(Number(nextStreak) || 1)), DAILY_STREAK_REWARDS.length);
  return DAILY_STREAK_REWARDS[capped - 1];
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

async function addXp(guildId, userId, deltaXp, { countMessage = true } = {}) {
  const msgInc = countMessage ? 1 : 0;
  const upsert = await query(
    `INSERT INTO discord_bot.user_levels (guild_id, user_id, xp, level, messages_count, weekly_messages, updated_at)
     VALUES ($1, $2, $3, 0, $4, $4, NOW())
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       xp = LEAST(10000000, discord_bot.user_levels.xp + EXCLUDED.xp),
       messages_count = discord_bot.user_levels.messages_count + $4,
       weekly_messages = discord_bot.user_levels.weekly_messages + $4,
       updated_at = NOW()
     RETURNING xp, level`,
    [guildId, userId, Math.max(1, Math.floor(deltaXp)), msgInc]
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

async function adjustUserXp(guildId, userId, delta) {
  const safeDelta = Math.trunc(Number(delta) || 0);
  const res = await query(
    `WITH prev AS (
       SELECT xp, level FROM discord_bot.user_levels WHERE guild_id = $1 AND user_id = $2
     ),
     upserted AS (
       INSERT INTO discord_bot.user_levels (guild_id, user_id, xp, level, updated_at)
       VALUES ($1, $2, GREATEST(0, LEAST(10000000, $3::bigint)), 0, NOW())
       ON CONFLICT (guild_id, user_id) DO UPDATE SET
         xp = GREATEST(0, LEAST(10000000, discord_bot.user_levels.xp + $3::bigint)),
         updated_at = NOW()
       RETURNING xp, level
     )
     SELECT COALESCE((SELECT xp FROM prev), 0) AS prev_xp,
            COALESCE((SELECT level FROM prev), 0) AS prev_level,
            upserted.xp AS next_xp
     FROM upserted`,
    [guildId, userId, safeDelta]
  );
  const row = res.rows[0];
  const prevXp = Number(row?.prev_xp || 0);
  const prevLevel = Number(row?.prev_level || 0);
  const nextXp = Number(row?.next_xp || 0);
  const derived = calculateLevelFromXp(nextXp);
  await query(
    `UPDATE discord_bot.user_levels SET level = $3, updated_at = NOW() WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId, derived.level]
  );
  return {
    prevXp,
    prevLevel,
    xp: nextXp,
    level: derived.level,
    delta: nextXp - prevXp,
    leveledUp: derived.level > prevLevel,
    leveledDown: derived.level < prevLevel,
  };
}

async function setUserXp(guildId, userId, exactXp) {
  const nextTarget = Math.max(0, Math.min(10_000_000, Math.trunc(Number(exactXp) || 0)));
  const res = await query(
    `WITH prev AS (
       SELECT xp, level FROM discord_bot.user_levels WHERE guild_id = $1 AND user_id = $2
     ),
     upserted AS (
       INSERT INTO discord_bot.user_levels (guild_id, user_id, xp, level, updated_at)
       VALUES ($1, $2, $3::bigint, 0, NOW())
       ON CONFLICT (guild_id, user_id) DO UPDATE SET
         xp = $3::bigint,
         updated_at = NOW()
       RETURNING xp, level
     )
     SELECT COALESCE((SELECT xp FROM prev), 0) AS prev_xp,
            COALESCE((SELECT level FROM prev), 0) AS prev_level,
            upserted.xp AS next_xp
     FROM upserted`,
    [guildId, userId, nextTarget]
  );
  const row = res.rows[0];
  const prevXp = Number(row?.prev_xp || 0);
  const prevLevel = Number(row?.prev_level || 0);
  const nextXp = Number(row?.next_xp || 0);
  const derived = calculateLevelFromXp(nextXp);
  await query(
    `UPDATE discord_bot.user_levels SET level = $3, updated_at = NOW() WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId, derived.level]
  );
  return {
    prevXp,
    prevLevel,
    xp: nextXp,
    level: derived.level,
    delta: nextXp - prevXp,
    leveledUp: derived.level > prevLevel,
    leveledDown: derived.level < prevLevel,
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
    level: calculateLevelFromXp(Number(row.xp)).level,
    messagesCount: Number(row.messages_count),
  }));
}

async function claimDailyXp(guildId, userId) {
  const streakExpr = `CASE
    WHEN discord_bot.user_levels.last_daily_at IS NOT NULL
         AND (NOW() - discord_bot.user_levels.last_daily_at) <= INTERVAL '48 hours'
    THEN discord_bot.user_levels.daily_streak + 1
    ELSE 1
  END`;

  const res = await query(
    `INSERT INTO discord_bot.user_levels (guild_id, user_id, xp, level, daily_streak, last_daily_at, updated_at)
     VALUES ($1, $2, 150, 0, 1, NOW(), NOW())
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       daily_streak = ${streakExpr},
       xp = LEAST(10000000, discord_bot.user_levels.xp + (ARRAY[150, 190, 235, 285, 340, 400, 470, 545, 625, 750])[LEAST(10, GREATEST(1, ${streakExpr}))]),
       last_daily_at = NOW(),
       updated_at = NOW()
     WHERE discord_bot.user_levels.last_daily_at IS NULL
        OR (NOW() - discord_bot.user_levels.last_daily_at) >= INTERVAL '20 hours'
     RETURNING xp, level, daily_streak`,
    [guildId, userId]
  );

  if (res.rows.length === 0) {
    const existingRes = await query(
      `SELECT daily_streak, last_daily_at FROM discord_bot.user_levels WHERE guild_id = $1 AND user_id = $2`,
      [guildId, userId]
    );
    const existing = existingRes.rows[0];
    const lastTs = existing?.last_daily_at ? new Date(existing.last_daily_at).getTime() : Date.now();
    return {
      claimed: false,
      nextClaimAt: new Date(lastTs + DAILY_COOLDOWN_MS),
      streak: Number(existing?.daily_streak) || 0,
    };
  }

  const row = res.rows[0];
  const streak = Number(row.daily_streak) || 1;
  const rewardXp = calculateDailyReward(streak);
  const previousLevel = Number(row.level) || 0;
  const totalXp = Number(row.xp) || 0;
  const derived = calculateLevelFromXp(totalXp);

  if (derived.level !== previousLevel) {
    await query(
      `UPDATE discord_bot.user_levels SET level = $3, updated_at = NOW() WHERE guild_id = $1 AND user_id = $2`,
      [guildId, userId, derived.level]
    );
  }

  return {
    claimed: true,
    rewardXp,
    streak,
    xp: totalXp,
    level: derived.level,
    previousLevel,
    leveledUp: derived.level > previousLevel,
  };
}

async function resetUserDaily(guildId, userId, { resetStreak = false } = {}) {
  const existing = await query(
    `SELECT daily_streak, last_daily_at FROM discord_bot.user_levels WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );
  const prevStreak = Number(existing.rows[0]?.daily_streak || 0);

  if (resetStreak) {
    await query(
      `INSERT INTO discord_bot.user_levels (guild_id, user_id, xp, level, daily_streak, last_daily_at, updated_at)
       VALUES ($1, $2, 0, 0, 0, NULL, NOW())
       ON CONFLICT (guild_id, user_id) DO UPDATE SET
         daily_streak = 0,
         last_daily_at = NULL,
         updated_at = NOW()`,
      [guildId, userId]
    );
  } else {
    await query(
      `INSERT INTO discord_bot.user_levels (guild_id, user_id, xp, level, daily_streak, last_daily_at, updated_at)
       VALUES ($1, $2, 0, 0, 0, NULL, NOW())
       ON CONFLICT (guild_id, user_id) DO UPDATE SET
         last_daily_at = CASE
           WHEN discord_bot.user_levels.daily_streak > 0 THEN NOW() - INTERVAL '21 hours'
           ELSE NULL
         END,
         updated_at = NOW()`,
      [guildId, userId]
    );
  }

  return {
    prevStreak,
    nextStreak: resetStreak ? 0 : prevStreak,
    resetStreak: Boolean(resetStreak),
  };
}

async function addVoiceXp(guildId, userId, deltaXp, deltaMinutes) {
  const upsert = await query(
    `INSERT INTO discord_bot.user_levels (guild_id, user_id, xp, level, voice_minutes, updated_at)
     VALUES ($1, $2, $3, 0, $4, NOW())
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       xp = LEAST(10000000, discord_bot.user_levels.xp + EXCLUDED.xp),
       voice_minutes = discord_bot.user_levels.voice_minutes + EXCLUDED.voice_minutes,
       updated_at = NOW()
     RETURNING xp, level`,
    [guildId, userId, Math.max(1, Math.floor(deltaXp)), Math.max(1, Math.floor(deltaMinutes))]
  );
  const row = upsert.rows[0];
  const previousLevel = Number(row.level);
  const totalXp = Number(row.xp);
  const derived = calculateLevelFromXp(totalXp);
  if (derived.level > previousLevel) {
    await query(
      `UPDATE discord_bot.user_levels SET level = $3, updated_at = NOW() WHERE guild_id = $1 AND user_id = $2`,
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

async function getVoiceXpGuildIds() {
  const res = await query(
    `SELECT guild_id FROM discord_bot.guild_settings WHERE voice_xp_enabled = TRUE`
  );
  return res.rows.map((r) => r.guild_id);
}

async function setXpBoost(guildId, { multiplier = 2, expiresAt, label = null } = {}) {
  const safeMult = Math.min(5, Math.max(1.1, Math.round((Number(multiplier) || 2) * 100) / 100));
  const safeLabel = label ? String(label).trim().slice(0, 80) : null;
  const safeExpires = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, xp_boost_multiplier, xp_boost_expires_at, xp_boost_label, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       xp_boost_multiplier = EXCLUDED.xp_boost_multiplier,
       xp_boost_expires_at = EXCLUDED.xp_boost_expires_at,
       xp_boost_label = EXCLUDED.xp_boost_label,
       updated_at = NOW()
     RETURNING xp_boost_multiplier, xp_boost_expires_at, xp_boost_label`,
    [guildId, safeMult, safeExpires, safeLabel]
  );
  return res.rows[0];
}

async function clearXpBoost(guildId) {
  await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, xp_boost_multiplier, xp_boost_expires_at, xp_boost_label, updated_at)
     VALUES ($1, 1, NULL, NULL, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       xp_boost_multiplier = 1,
       xp_boost_expires_at = NULL,
       xp_boost_label = NULL,
       updated_at = NOW()`,
    [guildId]
  );
  return true;
}

async function expireStaleXpBoosts() {
  const res = await query(
    `UPDATE discord_bot.guild_settings
     SET xp_boost_multiplier = 1,
         xp_boost_expires_at = NULL,
         xp_boost_label = NULL,
         updated_at = NOW()
     WHERE xp_boost_expires_at IS NOT NULL
       AND xp_boost_expires_at <= NOW()
     RETURNING guild_id, xp_boost_multiplier, xp_boost_label`
  );
  return res.rows;
}

module.exports = {
  DAILY_STREAK_REWARDS,
  DAILY_COOLDOWN_MS,
  DAILY_STREAK_GRACE_MS,
  xpForLevel,
  calculateLevelFromXp,
  calculateDailyReward,
  setLevelRole,
  removeLevelRole,
  getLevelRoles,
  getEarnedLevelRoles,
  addXpIgnoredChannel,
  removeXpIgnoredChannel,
  isXpChannelIgnored,
  getXpIgnoredChannels,
  addXp,
  adjustUserXp,
  setUserXp,
  getUserLevel,
  getLeaderboard,
  claimDailyXp,
  resetUserDaily,
  addVoiceXp,
  getVoiceXpGuildIds,
  setXpBoost,
  clearXpBoost,
  expireStaleXpBoosts,
};
