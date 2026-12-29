'use strict';

const { query } = require('./pool');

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
    `SELECT guild_id, welcome_channel_id, welcome_message, goodbye_channel_id, goodbye_message,
            audit_log_channel_id, auto_role_id, chatter_enabled, ambient_chatter_enabled, ai_chatter_enabled, chatter_mode, chatter_mode_switched_at,
            temp_vc_channel_id, temp_vc_category_id, command_prefix,
            starboard_channel_id, starboard_threshold,
            automod_anti_invite, automod_max_mentions, automod_bad_words,
            automod_flood_limit, automod_flood_window_sec, automod_flood_timeout_min,
            role_persist_enabled,
            suggest_channel_id, counting_channel_id,
            warn_timeout_threshold, warn_timeout_minutes, warn_kick_threshold,
            honeypot_channel_id, honeypot_action,
            booster_channel_id, booster_role_id, booster_message,
            birthday_channel_id,
            weekly_channel_id, weekly_role_id, weekly_last_recap_at,
            voice_xp_enabled,
            default_music_volume,
            music_channel_id, music_channel_message_id,
            ticket_category_id, ticket_support_role_id,
            report_channel_id, confess_channel_id, qotd_channel_id, qotd_last_posted_date,
            wordchain_channel_id, anniversary_channel_id, anniversary_last_date,
            weekend_double_xp, gg_rewards_enabled,
            log_message_channel_id, log_mod_channel_id, log_member_channel_id,
            log_voice_channel_id, log_server_channel_id,
            log_disabled_categories, log_ignored_channels,
            log_voice_media_enabled, level_up_channel_id,
            xp_boost_multiplier, xp_boost_expires_at, xp_boost_label,
            updated_at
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

const LOG_CATEGORY_COLUMNS = {
  all: 'audit_log_channel_id',
  message: 'log_message_channel_id',
  mod: 'log_mod_channel_id',
  member: 'log_member_channel_id',
  voice: 'log_voice_channel_id',
  server: 'log_server_channel_id',
};

async function setLogCategoryChannel(guildId, category, channelId) {
  const col = LOG_CATEGORY_COLUMNS[category];
  if (!col) throw new Error('Invalid log category.');
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, ${col}, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       ${col} = EXCLUDED.${col},
       log_disabled_categories = COALESCE(discord_bot.guild_settings.log_disabled_categories, '[]'::jsonb) - $3::text,
       updated_at = NOW()
     RETURNING guild_id, ${col} AS channel_id, updated_at`,
    [guildId, channelId, category]
  );
  return res.rows[0];
}

async function clearLogCategoryChannel(guildId, category) {
  const col = LOG_CATEGORY_COLUMNS[category];
  if (!col) throw new Error('Invalid log category.');
  const res = await query(
    `UPDATE discord_bot.guild_settings
     SET ${col} = NULL, updated_at = NOW()
     WHERE guild_id = $1`,
    [guildId]
  );
  return (res.rowCount || 0) > 0;
}

async function setLogCategoryEnabled(guildId, category, enabled) {
  if (!['message', 'mod', 'member', 'voice', 'server'].includes(category)) {
    throw new Error('Invalid log category.');
  }
  const existing = await getGuildSettings(guildId);
  const current = Array.isArray(existing?.log_disabled_categories)
    ? [...new Set(existing.log_disabled_categories.map(String))]
    : [];
  const next = enabled
    ? current.filter((c) => c !== category)
    : [...new Set([...current, category])];
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, log_disabled_categories, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       log_disabled_categories = EXCLUDED.log_disabled_categories,
       updated_at = NOW()
     RETURNING log_disabled_categories`,
    [guildId, JSON.stringify(next)]
  );
  return res.rows[0]?.log_disabled_categories || [];
}

async function addLogIgnoredChannel(guildId, channelId) {
  const existing = await getGuildSettings(guildId);
  const current = Array.isArray(existing?.log_ignored_channels)
    ? [...new Set(existing.log_ignored_channels.map(String))]
    : [];
  if (!current.includes(channelId)) current.push(channelId);
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, log_ignored_channels, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       log_ignored_channels = EXCLUDED.log_ignored_channels,
       updated_at = NOW()
     RETURNING log_ignored_channels`,
    [guildId, JSON.stringify(current.slice(-50))]
  );
  return res.rows[0]?.log_ignored_channels || [];
}

async function removeLogIgnoredChannel(guildId, channelId) {
  const existing = await getGuildSettings(guildId);
  const current = Array.isArray(existing?.log_ignored_channels)
    ? [...new Set(existing.log_ignored_channels.map(String))]
    : [];
  const next = current.filter((id) => id !== channelId);
  await query(
    `UPDATE discord_bot.guild_settings
     SET log_ignored_channels = $2::jsonb, updated_at = NOW()
     WHERE guild_id = $1`,
    [guildId, JSON.stringify(next)]
  );
  return next;
}

async function createModCase(guildId, { action, moderatorId = null, targetId = null, reason = null, duration = null } = {}) {
  const res = await query(
    `INSERT INTO discord_bot.mod_cases (guild_id, case_number, action, moderator_id, target_id, reason, duration)
     VALUES (
       $1,
       COALESCE((SELECT MAX(case_number) + 1 FROM discord_bot.mod_cases WHERE guild_id = $1), 1),
       $2, $3, $4, $5, $6
     )
     RETURNING id, guild_id, case_number, action, moderator_id, target_id, reason, duration, created_at`,
    [
      guildId,
      String(action || 'Action').slice(0, 40),
      moderatorId || null,
      targetId || null,
      reason ? String(reason).slice(0, 500) : null,
      duration ? String(duration).slice(0, 64) : null,
    ]
  );
  return res.rows[0] || null;
}

const {
  getModCase,
  getModCasesByTarget,
  getRecentModCases,
  updateModCaseReason,
  setLogVoiceMediaEnabled,
  upsertMessageSnapshot,
  upsertMessageSnapshotsBatch,
  getMessageSnapshot,
  getMessageSnapshots,
  deleteMessageSnapshot,
  pruneOldMessageSnapshots,
} = require('./logsRepository');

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

const DAILY_STREAK_REWARDS = [150, 190, 235, 285, 340, 400, 470, 545, 625, 750];

function calculateDailyReward(nextStreak) {
  const capped = Math.min(Math.max(1, Math.floor(Number(nextStreak) || 1)), DAILY_STREAK_REWARDS.length);
  return DAILY_STREAK_REWARDS[capped - 1];
}

const DAILY_COOLDOWN_MS = 20 * 60 * 60 * 1000;
const DAILY_STREAK_GRACE_MS = 48 * 60 * 60 * 1000;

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

// --- Goodbye ---
async function setGoodbyeChannel(guildId, channelId, message = null) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, goodbye_channel_id, goodbye_message, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       goodbye_channel_id = EXCLUDED.goodbye_channel_id,
       goodbye_message = COALESCE(EXCLUDED.goodbye_message, discord_bot.guild_settings.goodbye_message),
       updated_at = NOW()
     RETURNING guild_id, goodbye_channel_id, goodbye_message`,
    [guildId, channelId, message ? message.slice(0, 500) : null]
  );
  return res.rows[0];
}

async function disableGoodbyeChannel(guildId) {
  const res = await query(
    `UPDATE discord_bot.guild_settings
     SET goodbye_channel_id = NULL, updated_at = NOW()
     WHERE guild_id = $1`,
    [guildId]
  );
  return (res.rowCount || 0) > 0;
}

// --- Starboard ---
async function setStarboardConfig(guildId, channelId, threshold = 3) {
  const safeThreshold = Math.min(25, Math.max(1, Math.floor(Number(threshold) || 3)));
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, starboard_channel_id, starboard_threshold, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       starboard_channel_id = EXCLUDED.starboard_channel_id,
       starboard_threshold = EXCLUDED.starboard_threshold,
       updated_at = NOW()
     RETURNING guild_id, starboard_channel_id, starboard_threshold`,
    [guildId, channelId, safeThreshold]
  );
  return res.rows[0];
}

async function disableStarboard(guildId) {
  const res = await query(
    `UPDATE discord_bot.guild_settings
     SET starboard_channel_id = NULL, updated_at = NOW()
     WHERE guild_id = $1`,
    [guildId]
  );
  return (res.rowCount || 0) > 0;
}

async function getStarboardEntry(guildId, sourceMessageId) {
  const res = await query(
    `SELECT * FROM discord_bot.starboard_entries
     WHERE guild_id = $1 AND source_message_id = $2`,
    [guildId, sourceMessageId]
  );
  return res.rows[0] || null;
}

async function upsertStarboardEntry({ guildId, sourceMessageId, sourceChannelId, starboardMessageId, starCount }) {
  const res = await query(
    `INSERT INTO discord_bot.starboard_entries (guild_id, source_message_id, source_channel_id, starboard_message_id, star_count)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (guild_id, source_message_id) DO UPDATE SET
       starboard_message_id = EXCLUDED.starboard_message_id,
       star_count = EXCLUDED.star_count
     RETURNING *`,
    [guildId, sourceMessageId, sourceChannelId, starboardMessageId, starCount]
  );
  return res.rows[0];
}

// --- Auto-Mod ---
async function setAutomodAntiInvite(guildId, enabled) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, automod_anti_invite, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       automod_anti_invite = EXCLUDED.automod_anti_invite,
       updated_at = NOW()
     RETURNING guild_id, automod_anti_invite`,
    [guildId, Boolean(enabled)]
  );
  return res.rows[0];
}

async function setAutomodMaxMentions(guildId, max) {
  const safeMax = Math.min(20, Math.max(0, Math.floor(Number(max) || 0)));
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, automod_max_mentions, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       automod_max_mentions = EXCLUDED.automod_max_mentions,
       updated_at = NOW()
     RETURNING guild_id, automod_max_mentions`,
    [guildId, safeMax]
  );
  return res.rows[0];
}

async function setAutomodFlood(guildId, limit, windowSec = 5, timeoutMin = 0) {
  const rawLimit = Math.floor(Number(limit) || 0);
  const safeLimit = rawLimit <= 0 ? 0 : Math.min(20, Math.max(3, rawLimit));
  const safeWindow = Math.min(30, Math.max(2, Math.floor(Number(windowSec) || 5)));
  const safeTimeout = Math.min(60, Math.max(0, Math.floor(Number(timeoutMin) || 0)));
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (
       guild_id, automod_flood_limit, automod_flood_window_sec, automod_flood_timeout_min, updated_at
     )
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       automod_flood_limit = EXCLUDED.automod_flood_limit,
       automod_flood_window_sec = EXCLUDED.automod_flood_window_sec,
       automod_flood_timeout_min = EXCLUDED.automod_flood_timeout_min,
       updated_at = NOW()
     RETURNING guild_id, automod_flood_limit, automod_flood_window_sec, automod_flood_timeout_min`,
    [guildId, safeLimit, safeWindow, safeTimeout]
  );
  return res.rows[0];
}

async function addAutomodBadWord(guildId, word) {
  const clean = String(word || '').trim().toLowerCase().slice(0, 40);
  if (!clean) throw new Error('Word cannot be empty.');
  const settings = await getGuildSettings(guildId);
  const current = Array.isArray(settings?.automod_bad_words) ? settings.automod_bad_words : [];
  if (current.includes(clean)) return current;
  if (current.length >= 50) throw new Error('Maximum of 50 blocked words reached.');
  const next = [...current, clean];
  await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, automod_bad_words, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       automod_bad_words = EXCLUDED.automod_bad_words,
       updated_at = NOW()`,
    [guildId, JSON.stringify(next)]
  );
  return next;
}

async function removeAutomodBadWord(guildId, word) {
  const clean = String(word || '').trim().toLowerCase();
  const settings = await getGuildSettings(guildId);
  const current = Array.isArray(settings?.automod_bad_words) ? settings.automod_bad_words : [];
  if (!current.includes(clean)) return { removed: false, words: current };
  const next = current.filter((w) => w !== clean);
  await query(
    `UPDATE discord_bot.guild_settings
     SET automod_bad_words = $2::jsonb, updated_at = NOW()
     WHERE guild_id = $1`,
    [guildId, JSON.stringify(next)]
  );
  return { removed: true, words: next };
}

// --- Tickets ---
async function setTicketConfig(guildId, categoryId = null, supportRoleId = null) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, ticket_category_id, ticket_support_role_id, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       ticket_category_id = EXCLUDED.ticket_category_id,
       ticket_support_role_id = EXCLUDED.ticket_support_role_id,
       updated_at = NOW()
     RETURNING guild_id, ticket_category_id, ticket_support_role_id`,
    [guildId, categoryId, supportRoleId]
  );
  return res.rows[0];
}

async function getOpenTicketByUser(guildId, ownerId) {
  const res = await query(
    `SELECT * FROM discord_bot.tickets
     WHERE guild_id = $1 AND owner_id = $2 AND status = 'open'
     LIMIT 1`,
    [guildId, ownerId]
  );
  return res.rows[0] || null;
}

async function getTicket(channelId) {
  const res = await query(
    `SELECT * FROM discord_bot.tickets WHERE channel_id = $1`,
    [channelId]
  );
  return res.rows[0] || null;
}

async function createTicket(channelId, guildId, ownerId) {
  const res = await query(
    `INSERT INTO discord_bot.tickets (channel_id, guild_id, owner_id, status)
     VALUES ($1, $2, $3, 'open')
     RETURNING *`,
    [channelId, guildId, ownerId]
  );
  return res.rows[0];
}

async function closeTicketRecord(channelId) {
  const res = await query(
    `UPDATE discord_bot.tickets
     SET status = 'closed', closed_at = NOW()
     WHERE channel_id = $1
     RETURNING *`,
    [channelId]
  );
  return res.rows[0] || null;
}

// --- Reminders ---
async function createReminder({ guildId, channelId, userId, message, remindAt }) {
  const cntRes = await query(
    `SELECT COUNT(*)::int AS cnt
     FROM discord_bot.reminders
     WHERE guild_id = $1 AND user_id = $2 AND sent = FALSE`,
    [guildId, userId]
  );
  if ((cntRes.rows[0]?.cnt || 0) >= 15) {
    throw new Error('Maximum of 15 pending reminders reached. Cancel one first.');
  }

  const res = await query(
    `INSERT INTO discord_bot.reminders (guild_id, channel_id, user_id, message, remind_at)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [guildId, channelId, userId, String(message || '').slice(0, 300), remindAt]
  );
  return res.rows[0];
}

async function getUserReminders(guildId, userId) {
  const res = await query(
    `SELECT id, channel_id, message, remind_at
     FROM discord_bot.reminders
     WHERE guild_id = $1 AND user_id = $2 AND sent = FALSE
     ORDER BY remind_at ASC
     LIMIT 15`,
    [guildId, userId]
  );
  return res.rows;
}

async function cancelReminder(id, userId) {
  const res = await query(
    `DELETE FROM discord_bot.reminders
     WHERE id = $1 AND user_id = $2 AND sent = FALSE`,
    [id, userId]
  );
  return (res.rowCount || 0) > 0;
}

async function getDueReminders() {
  const res = await query(
    `SELECT * FROM discord_bot.reminders
     WHERE sent = FALSE AND remind_at <= NOW()
     ORDER BY remind_at ASC
     LIMIT 25`
  );
  return res.rows;
}

async function markReminderSent(id) {
  await query(
    `UPDATE discord_bot.reminders SET sent = TRUE WHERE id = $1`,
    [id]
  );
}

// --- Server Tags ---
async function setTag(guildId, name, content, createdBy) {
  const cleanName = String(name || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
  if (!cleanName) throw new Error('Tag name must use letters, numbers, - or _.');
  const res = await query(
    `INSERT INTO discord_bot.tags (guild_id, name, content, created_by, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (guild_id, name) DO UPDATE SET
       content = EXCLUDED.content,
       created_by = EXCLUDED.created_by,
       updated_at = NOW()
     RETURNING *`,
    [guildId, cleanName, String(content || '').slice(0, 2000), createdBy]
  );
  return res.rows[0];
}

async function deleteTag(guildId, name) {
  const cleanName = String(name || '').trim().toLowerCase();
  const res = await query(
    `DELETE FROM discord_bot.tags WHERE guild_id = $1 AND name = $2`,
    [guildId, cleanName]
  );
  return (res.rowCount || 0) > 0;
}

async function getTag(guildId, name) {
  const cleanName = String(name || '').trim().toLowerCase();
  const res = await query(
    `SELECT * FROM discord_bot.tags WHERE guild_id = $1 AND name = $2`,
    [guildId, cleanName]
  );
  return res.rows[0] || null;
}

async function getTags(guildId) {
  const res = await query(
    `SELECT name, content, updated_at
     FROM discord_bot.tags
     WHERE guild_id = $1
     ORDER BY name ASC
     LIMIT 50`,
    [guildId]
  );
  return res.rows;
}

// --- Self-Assignable Roles ---
async function addSelfRole(guildId, roleId, description = null) {
  const res = await query(
    `INSERT INTO discord_bot.self_roles (guild_id, role_id, description)
     VALUES ($1, $2, $3)
     ON CONFLICT (guild_id, role_id) DO UPDATE SET
       description = EXCLUDED.description
     RETURNING *`,
    [guildId, roleId, description ? String(description).slice(0, 100) : null]
  );
  return res.rows[0];
}

async function removeSelfRole(guildId, roleId) {
  const res = await query(
    `DELETE FROM discord_bot.self_roles WHERE guild_id = $1 AND role_id = $2`,
    [guildId, roleId]
  );
  return (res.rowCount || 0) > 0;
}

async function getSelfRoles(guildId) {
  const res = await query(
    `SELECT role_id, description FROM discord_bot.self_roles
     WHERE guild_id = $1
     ORDER BY created_at ASC
     LIMIT 25`,
    [guildId]
  );
  return res.rows;
}

async function isSelfRole(guildId, roleId) {
  const res = await query(
    `SELECT 1 FROM discord_bot.self_roles WHERE guild_id = $1 AND role_id = $2`,
    [guildId, roleId]
  );
  return (res.rowCount || 0) > 0;
}

// --- Multi Auto-Roles & Role Persist ---
async function setRolePersistEnabled(guildId, enabled) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, role_persist_enabled, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       role_persist_enabled = EXCLUDED.role_persist_enabled,
       updated_at = NOW()
     RETURNING guild_id, role_persist_enabled`,
    [guildId, Boolean(enabled)]
  );
  return res.rows[0];
}

async function addAutorole(guildId, roleId, delayMinutes = 0, humansOnly = true) {
  const existing = await query(
    `SELECT 1 FROM discord_bot.autoroles WHERE guild_id = $1 AND role_id = $2`,
    [guildId, roleId]
  );
  if (existing.rowCount === 0) {
    const cnt = await query(
      `SELECT COUNT(*)::int AS cnt FROM discord_bot.autoroles WHERE guild_id = $1`,
      [guildId]
    );
    if ((cnt.rows[0]?.cnt || 0) >= 10) {
      throw new Error('Maximum of 10 auto-roles per server reached.');
    }
  }
  const safeDelay = Math.min(1440, Math.max(0, Math.floor(Number(delayMinutes) || 0)));
  const res = await query(
    `INSERT INTO discord_bot.autoroles (guild_id, role_id, delay_minutes, humans_only)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (guild_id, role_id) DO UPDATE SET
       delay_minutes = EXCLUDED.delay_minutes,
       humans_only = EXCLUDED.humans_only
     RETURNING *`,
    [guildId, roleId, safeDelay, Boolean(humansOnly)]
  );
  return res.rows[0];
}

async function removeAutorole(guildId, roleId) {
  const res = await query(
    `DELETE FROM discord_bot.autoroles WHERE guild_id = $1 AND role_id = $2`,
    [guildId, roleId]
  );
  return (res.rowCount || 0) > 0;
}

async function getAutoroles(guildId) {
  const res = await query(
    `SELECT role_id, delay_minutes, humans_only
     FROM discord_bot.autoroles
     WHERE guild_id = $1
     ORDER BY created_at ASC`,
    [guildId]
  );
  return res.rows;
}

async function schedulePendingAutorole(guildId, userId, roleId, grantAt) {
  await query(
    `INSERT INTO discord_bot.pending_autoroles (guild_id, user_id, role_id, grant_at)
     VALUES ($1, $2, $3, $4)`,
    [guildId, userId, roleId, grantAt]
  );
}

async function getDuePendingAutoroles() {
  const res = await query(
    `SELECT id, guild_id, user_id, role_id
     FROM discord_bot.pending_autoroles
     WHERE grant_at <= NOW()
     ORDER BY grant_at ASC
     LIMIT 50`
  );
  return res.rows;
}

async function deletePendingAutorole(id) {
  await query(`DELETE FROM discord_bot.pending_autoroles WHERE id = $1`, [id]);
}

async function savePersistedRoles(guildId, userId, roleIds) {
  const clean = [...new Set((Array.isArray(roleIds) ? roleIds : []).filter(Boolean))].slice(0, 50);
  await query(
    `INSERT INTO discord_bot.persisted_roles (guild_id, user_id, role_ids, updated_at)
     VALUES ($1, $2, $3::jsonb, NOW())
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       role_ids = EXCLUDED.role_ids,
       updated_at = NOW()`,
    [guildId, userId, JSON.stringify(clean)]
  );
}

async function getPersistedRoles(guildId, userId) {
  const res = await query(
    `SELECT role_ids FROM discord_bot.persisted_roles WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );
  return Array.isArray(res.rows[0]?.role_ids) ? res.rows[0].role_ids : [];
}

async function clearPersistedRoles(guildId, userId) {
  const res = await query(
    `DELETE FROM discord_bot.persisted_roles WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );
  return (res.rowCount || 0) > 0;
}

// --- Highlights ---
async function addHighlight(guildId, userId, keyword) {
  const clean = String(keyword || '').trim().toLowerCase();
  if (clean.length < 2 || clean.length > 40) {
    throw new Error('Keyword must be between 2 and 40 characters.');
  }
  const existing = await query(
    `SELECT 1 FROM discord_bot.highlights WHERE guild_id = $1 AND user_id = $2 AND keyword = $3`,
    [guildId, userId, clean]
  );
  if (existing.rowCount > 0) return { keyword: clean, duplicate: true };
  const cnt = await query(
    `SELECT COUNT(*)::int AS cnt FROM discord_bot.highlights WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );
  if ((cnt.rows[0]?.cnt || 0) >= 10) {
    throw new Error('Maximum of 10 highlights per server reached.');
  }
  const res = await query(
    `INSERT INTO discord_bot.highlights (guild_id, user_id, keyword)
     VALUES ($1, $2, $3)
     RETURNING id, keyword`,
    [guildId, userId, clean]
  );
  return { ...res.rows[0], duplicate: false };
}

async function removeHighlight(guildId, userId, keyword) {
  const clean = String(keyword || '').trim().toLowerCase();
  const res = await query(
    `DELETE FROM discord_bot.highlights WHERE guild_id = $1 AND user_id = $2 AND keyword = $3`,
    [guildId, userId, clean]
  );
  return (res.rowCount || 0) > 0;
}

async function clearUserHighlights(guildId, userId) {
  const res = await query(
    `DELETE FROM discord_bot.highlights WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );
  return res.rowCount || 0;
}

async function getUserHighlights(guildId, userId) {
  const res = await query(
    `SELECT keyword, created_at
     FROM discord_bot.highlights
     WHERE guild_id = $1 AND user_id = $2
     ORDER BY keyword ASC`,
    [guildId, userId]
  );
  return res.rows;
}

async function getGuildHighlights(guildId) {
  const res = await query(
    `SELECT user_id, keyword
     FROM discord_bot.highlights
     WHERE guild_id = $1`,
    [guildId]
  );
  return res.rows;
}

// --- Temp-Bans ---
async function createTempBan({ guildId, userId, moderatorId, reason, unbanAt }) {
  const res = await query(
    `INSERT INTO discord_bot.temp_bans (guild_id, user_id, moderator_id, reason, unban_at)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [guildId, userId, moderatorId, String(reason || 'Tempban').slice(0, 500), unbanAt]
  );
  return res.rows[0];
}

async function getDueTempBans() {
  const res = await query(
    `SELECT * FROM discord_bot.temp_bans
     WHERE unbanned = FALSE AND unban_at <= NOW()
     ORDER BY unban_at ASC
     LIMIT 25`
  );
  return res.rows;
}

async function markTempBanUnbanned(id) {
  await query(`UPDATE discord_bot.temp_bans SET unbanned = TRUE WHERE id = $1`, [id]);
}

// --- Scheduled Auto-Messages ---
async function createAutoMessage({ guildId, channelId, title = null, content, intervalSec, nextRunAt, createdBy }) {
  const cnt = await query(
    `SELECT COUNT(*)::int AS cnt FROM discord_bot.auto_messages WHERE guild_id = $1`,
    [guildId]
  );
  if ((cnt.rows[0]?.cnt || 0) >= 10) {
    throw new Error('Maximum of 10 scheduled auto-messages per server reached.');
  }
  const res = await query(
    `INSERT INTO discord_bot.auto_messages (guild_id, channel_id, title, content, interval_sec, next_run_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      guildId,
      channelId,
      title ? String(title).slice(0, 200) : null,
      String(content || '').slice(0, 1800),
      Math.max(1800, Math.floor(Number(intervalSec) || 3600)),
      nextRunAt,
      createdBy,
    ]
  );
  return res.rows[0];
}

async function getAutoMessages(guildId) {
  const res = await query(
    `SELECT id, channel_id, title, content, interval_sec, next_run_at
     FROM discord_bot.auto_messages
     WHERE guild_id = $1
     ORDER BY id ASC`,
    [guildId]
  );
  return res.rows;
}

async function deleteAutoMessage(guildId, id) {
  const res = await query(
    `DELETE FROM discord_bot.auto_messages WHERE guild_id = $1 AND id = $2`,
    [guildId, id]
  );
  return (res.rowCount || 0) > 0;
}

async function getDueAutoMessages() {
  const res = await query(
    `SELECT * FROM discord_bot.auto_messages
     WHERE next_run_at <= NOW()
     ORDER BY next_run_at ASC
     LIMIT 25`
  );
  return res.rows;
}

async function advanceAutoMessage(id, nextRunAt) {
  await query(
    `UPDATE discord_bot.auto_messages SET next_run_at = $2 WHERE id = $1`,
    [id, nextRunAt]
  );
}

// --- Voice XP ---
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

// --- Opt-In Module Setters ---
const ALLOWED_GUILD_COLUMNS = new Set([
  'suggest_channel_id',
  'counting_channel_id',
  'birthday_channel_id',
  'level_up_channel_id',
  'voice_xp_enabled',
  'ai_chatter_enabled',
  'chatter_mode',
  'log_voice_media_enabled',
]);

async function upsertGuildColumn(guildId, column, value) {
  if (!ALLOWED_GUILD_COLUMNS.has(column)) {
    throw new Error(`Unsupported guild column: ${column}`);
  }
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, ${column}, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       ${column} = EXCLUDED.${column},
       updated_at = NOW()
     RETURNING guild_id, ${column}`,
    [guildId, value]
  );
  return res.rows[0];
}

async function setSuggestChannel(guildId, channelId) {
  return upsertGuildColumn(guildId, 'suggest_channel_id', channelId);
}

async function setCountingChannel(guildId, channelId) {
  return upsertGuildColumn(guildId, 'counting_channel_id', channelId);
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

async function setLevelUpChannel(guildId, channelId) {
  return upsertGuildColumn(guildId, 'level_up_channel_id', channelId || null);
}

const GUILD_CHANNEL_ID_COLUMNS = [
  'welcome_channel_id',
  'goodbye_channel_id',
  'audit_log_channel_id',
  'log_message_channel_id',
  'log_mod_channel_id',
  'log_member_channel_id',
  'log_voice_channel_id',
  'log_server_channel_id',
  'starboard_channel_id',
  'suggest_channel_id',
  'counting_channel_id',
  'wordchain_channel_id',
  'honeypot_channel_id',
  'booster_channel_id',
  'birthday_channel_id',
  'weekly_channel_id',
  'music_channel_id',
  'report_channel_id',
  'confess_channel_id',
  'qotd_channel_id',
  'anniversary_channel_id',
  'level_up_channel_id',
];

const GUILD_CHANNEL_COLUMN_LABELS = {
  welcome_channel_id: 'Welcome',
  goodbye_channel_id: 'Goodbye',
  audit_log_channel_id: 'Audit Log',
  log_message_channel_id: 'Message Log',
  log_mod_channel_id: 'Moderation Log',
  log_member_channel_id: 'Member Log',
  log_voice_channel_id: 'Voice Log',
  log_server_channel_id: 'Server Log',
  starboard_channel_id: 'Starboard',
  suggest_channel_id: 'Suggestions',
  counting_channel_id: 'Counting',
  wordchain_channel_id: 'Word Chain',
  honeypot_channel_id: 'Honeypot',
  booster_channel_id: 'Booster Rewards',
  birthday_channel_id: 'Birthdays',
  weekly_channel_id: 'Weekly Recap',
  music_channel_id: 'Music Request',
  report_channel_id: 'Reports',
  confess_channel_id: 'Confessions',
  qotd_channel_id: 'QOTD',
  anniversary_channel_id: 'Anniversaries',
  level_up_channel_id: 'Level-Up Channel',
};

async function clearGuildChannelReferences(guildId, channelId) {
  if (!guildId || !channelId) return [];
  const cid = String(channelId);
  const res = await query(
    `SELECT * FROM discord_bot.guild_settings WHERE guild_id = $1`,
    [guildId]
  );
  const row = res.rows[0] || null;
  const resetLabels = [];

  if (row) {
    const matchedCols = GUILD_CHANNEL_ID_COLUMNS.filter((col) => row[col] && String(row[col]) === cid);
    for (const col of matchedCols) {
      resetLabels.push(GUILD_CHANNEL_COLUMN_LABELS[col] || col);
    }
    const ignoredList = Array.isArray(row.log_ignored_channels) ? row.log_ignored_channels.map(String) : [];
    const hadIgnored = ignoredList.includes(cid);
    if (hadIgnored) resetLabels.push('Log Ignored Channels');

    if (matchedCols.length > 0 || hadIgnored) {
      const assignments = GUILD_CHANNEL_ID_COLUMNS.map(
        (col) => `${col} = CASE WHEN ${col} = $2 THEN NULL ELSE ${col} END`
      );
      assignments.push(`music_channel_message_id = CASE WHEN music_channel_id = $2 THEN NULL ELSE music_channel_message_id END`);
      const params = [guildId, cid];
      if (hadIgnored) {
        const filtered = ignoredList.filter((id) => id !== cid);
        params.push(JSON.stringify(filtered));
        assignments.push(`log_ignored_channels = $${params.length}::jsonb`);
      }
      await query(
        `UPDATE discord_bot.guild_settings
         SET ${assignments.join(',\n             ')},
             updated_at = NOW()
         WHERE guild_id = $1`,
        params
      );
    }
  }

  const xpDel = await query(
    `DELETE FROM discord_bot.xp_ignored_channels WHERE guild_id = $1 AND channel_id = $2`,
    [guildId, cid]
  ).catch(() => ({ rowCount: 0 }));
  if (xpDel.rowCount > 0) resetLabels.push('XP Ignored Channels');

  const autoDel = await query(
    `DELETE FROM discord_bot.auto_messages WHERE guild_id = $1 AND channel_id = $2`,
    [guildId, cid]
  ).catch(() => ({ rowCount: 0 }));
  if (autoDel.rowCount > 0) resetLabels.push(`Auto Messages (${autoDel.rowCount})`);

  await query(
    `UPDATE discord_bot.tickets SET status = 'closed', closed_at = NOW() WHERE channel_id = $1 AND status = 'open'`,
    [cid]
  ).catch(() => {});

  return resetLabels;
}

async function replaceGuildChannelReferences(guildId, oldChannelId, newChannelId) {
  if (!guildId || !oldChannelId || !newChannelId) return false;
  const assignments = GUILD_CHANNEL_ID_COLUMNS.map(
    (col) => `${col} = CASE WHEN ${col} = $2 THEN $3 ELSE ${col} END`
  ).join(',\n       ');
  await query(
    `UPDATE discord_bot.guild_settings
     SET ${assignments},
         updated_at = NOW()
     WHERE guild_id = $1`,
    [guildId, String(oldChannelId), String(newChannelId)]
  );
  return true;
}

async function setWarnEscalation(guildId, timeoutThreshold, timeoutMinutes, kickThreshold) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (
       guild_id, warn_timeout_threshold, warn_timeout_minutes, warn_kick_threshold, updated_at
     )
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       warn_timeout_threshold = EXCLUDED.warn_timeout_threshold,
       warn_timeout_minutes = EXCLUDED.warn_timeout_minutes,
       warn_kick_threshold = EXCLUDED.warn_kick_threshold,
       updated_at = NOW()
     RETURNING guild_id, warn_timeout_threshold, warn_timeout_minutes, warn_kick_threshold`,
    [
      guildId,
      Math.max(0, Math.min(20, Math.floor(Number(timeoutThreshold) || 0))),
      Math.max(5, Math.min(40320, Math.floor(Number(timeoutMinutes) || 60))),
      Math.max(0, Math.min(20, Math.floor(Number(kickThreshold) || 0))),
    ]
  );
  return res.rows[0];
}

async function setHoneypotConfig(guildId, channelId, action = 'timeout') {
  const safeAction = ['timeout', 'kick', 'ban'].includes(action) ? action : 'timeout';
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, honeypot_channel_id, honeypot_action, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       honeypot_channel_id = EXCLUDED.honeypot_channel_id,
       honeypot_action = EXCLUDED.honeypot_action,
       updated_at = NOW()
     RETURNING guild_id, honeypot_channel_id, honeypot_action`,
    [guildId, channelId, safeAction]
  );
  return res.rows[0];
}

async function setBoosterConfig(guildId, channelId, roleId = null, message = null) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, booster_channel_id, booster_role_id, booster_message, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       booster_channel_id = EXCLUDED.booster_channel_id,
       booster_role_id = EXCLUDED.booster_role_id,
       booster_message = EXCLUDED.booster_message,
       updated_at = NOW()
     RETURNING guild_id, booster_channel_id, booster_role_id, booster_message`,
    [guildId, channelId, roleId, message ? String(message).slice(0, 500) : null]
  );
  return res.rows[0];
}

async function setBirthdayChannel(guildId, channelId) {
  return upsertGuildColumn(guildId, 'birthday_channel_id', channelId);
}

async function setWeeklyRecapConfig(guildId, channelId, roleId = null) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, weekly_channel_id, weekly_role_id, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       weekly_channel_id = EXCLUDED.weekly_channel_id,
       weekly_role_id = EXCLUDED.weekly_role_id,
       updated_at = NOW()
     RETURNING guild_id, weekly_channel_id, weekly_role_id`,
    [guildId, channelId, roleId]
  );
  return res.rows[0];
}

async function setVoiceXpEnabled(guildId, enabled) {
  return upsertGuildColumn(guildId, 'voice_xp_enabled', Boolean(enabled));
}

async function setAiChatterEnabled(guildId, enabled) {
  return upsertGuildColumn(guildId, 'ai_chatter_enabled', Boolean(enabled));
}

async function setChatterMode(guildId, mode) {
  const safeMode = ['tongkrongan', 'santai', 'campur'].includes(mode) ? mode : 'tongkrongan';
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, chatter_mode, chatter_mode_switched_at, updated_at)
     VALUES ($1, $2, NOW(), NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       chatter_mode = EXCLUDED.chatter_mode,
       chatter_mode_switched_at = NOW(),
       updated_at = NOW()
     RETURNING guild_id, chatter_mode, chatter_mode_switched_at`,
    [guildId, safeMode]
  );
  return res.rows[0];
}

async function setDefaultMusicVolume(guildId, percent) {
  const safeVol = Math.min(150, Math.max(1, Math.round(Number(percent) || 100)));
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, default_music_volume, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       default_music_volume = EXCLUDED.default_music_volume,
       updated_at = NOW()
     RETURNING guild_id, default_music_volume`,
    [guildId, safeVol]
  );
  return res.rows[0];
}

async function setMusicRequestChannel(guildId, channelId, messageId = null) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, music_channel_id, music_channel_message_id, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       music_channel_id = EXCLUDED.music_channel_id,
       music_channel_message_id = EXCLUDED.music_channel_message_id,
       updated_at = NOW()
     RETURNING guild_id, music_channel_id, music_channel_message_id`,
    [guildId, channelId, messageId]
  );
  return res.rows[0];
}

// --- Suggestions ---
async function createSuggestion({ guildId, channelId, authorId, content }) {
  const res = await query(
    `INSERT INTO discord_bot.suggestions (guild_id, channel_id, author_id, content)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [guildId, channelId, authorId, String(content || '').slice(0, 1500)]
  );
  return res.rows[0];
}

async function setSuggestionMessageId(id, messageId) {
  await query(`UPDATE discord_bot.suggestions SET message_id = $2 WHERE id = $1`, [id, messageId]);
}

async function getSuggestion(id) {
  const res = await query(`SELECT * FROM discord_bot.suggestions WHERE id = $1`, [id]);
  return res.rows[0] || null;
}

async function toggleSuggestionVote(id, userId, voteType) {
  const row = await getSuggestion(id);
  if (!row || row.status !== 'open') return null;
  const votes = { ...(row.votes || {}) };
  if (votes[userId] === voteType) delete votes[userId];
  else votes[userId] = voteType;
  const res = await query(
    `UPDATE discord_bot.suggestions SET votes = $2::jsonb WHERE id = $1 RETURNING *`,
    [id, JSON.stringify(votes)]
  );
  return res.rows[0];
}

async function reviewSuggestion(guildId, id, status, note = null) {
  const res = await query(
    `UPDATE discord_bot.suggestions
     SET status = $3, review_note = $4
     WHERE guild_id = $1 AND id = $2
     RETURNING *`,
    [guildId, id, status, note ? String(note).slice(0, 500) : null]
  );
  return res.rows[0] || null;
}

// --- Counting ---
async function getCountingState(guildId) {
  const res = await query(
    `SELECT guild_id, current_count, last_user_id, high_score
     FROM discord_bot.counting_state
     WHERE guild_id = $1`,
    [guildId]
  );
  return res.rows[0] || { guild_id: guildId, current_count: 0, last_user_id: null, high_score: 0 };
}

async function saveCountingState(guildId, currentCount, lastUserId, highScore) {
  await query(
    `INSERT INTO discord_bot.counting_state (guild_id, current_count, last_user_id, high_score, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       current_count = EXCLUDED.current_count,
       last_user_id = EXCLUDED.last_user_id,
       high_score = GREATEST(discord_bot.counting_state.high_score, EXCLUDED.high_score),
       updated_at = NOW()`,
    [guildId, currentCount, lastUserId, highScore]
  );
}

// --- Birthdays ---
async function setBirthday(guildId, userId, month, day) {
  const res = await query(
    `INSERT INTO discord_bot.birthdays (guild_id, user_id, birth_month, birth_day, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       birth_month = EXCLUDED.birth_month,
       birth_day = EXCLUDED.birth_day,
       updated_at = NOW()
     RETURNING *`,
    [guildId, userId, month, day]
  );
  return res.rows[0];
}

async function removeBirthday(guildId, userId) {
  const res = await query(
    `DELETE FROM discord_bot.birthdays WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );
  return (res.rowCount || 0) > 0;
}

async function getBirthday(guildId, userId) {
  const res = await query(
    `SELECT birth_month, birth_day FROM discord_bot.birthdays WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );
  return res.rows[0] || null;
}

async function getUpcomingBirthdays(guildId, limit = 15) {
  const res = await query(
    `SELECT user_id, birth_month, birth_day
     FROM discord_bot.birthdays
     WHERE guild_id = $1
     ORDER BY birth_month ASC, birth_day ASC
     LIMIT $2`,
    [guildId, limit]
  );
  return res.rows;
}

async function getDueBirthdays(month, day, year) {
  const res = await query(
    `SELECT b.guild_id, b.user_id, b.birth_month, b.birth_day, s.birthday_channel_id
     FROM discord_bot.birthdays b
     JOIN discord_bot.guild_settings s ON s.guild_id = b.guild_id
     WHERE s.birthday_channel_id IS NOT NULL
       AND b.birth_month = $1
       AND b.birth_day = $2
       AND b.last_wished_year < $3`,
    [month, day, year]
  );
  return res.rows;
}

async function markBirthdayWished(guildId, userId, year) {
  await query(
    `UPDATE discord_bot.birthdays SET last_wished_year = $3 WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId, year]
  );
}

// --- Weekly Recap ---
async function getWeeklyTopChatters(guildId, limit = 5) {
  const res = await query(
    `SELECT user_id, weekly_messages, voice_minutes
     FROM discord_bot.user_levels
     WHERE guild_id = $1 AND weekly_messages > 0
     ORDER BY weekly_messages DESC
     LIMIT $2`,
    [guildId, limit]
  );
  return res.rows;
}

async function resetWeeklyMessages(guildId) {
  await query(
    `UPDATE discord_bot.user_levels SET weekly_messages = 0 WHERE guild_id = $1`,
    [guildId]
  );
}

async function getGuildsDueWeeklyRecap() {
  const res = await query(
    `SELECT guild_id, weekly_channel_id, weekly_role_id, weekly_last_recap_at
     FROM discord_bot.guild_settings
     WHERE weekly_channel_id IS NOT NULL
       AND (weekly_last_recap_at IS NULL OR weekly_last_recap_at <= NOW() - INTERVAL '7 days')`
  );
  return res.rows;
}

async function markWeeklyRecapDone(guildId) {
  await query(
    `UPDATE discord_bot.guild_settings SET weekly_last_recap_at = NOW(), updated_at = NOW() WHERE guild_id = $1`,
    [guildId]
  );
}

// --- v3.19.0 Opt-In Module Setters ---
async function setReportChannel(guildId, channelId) {
  await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, report_channel_id, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       report_channel_id = EXCLUDED.report_channel_id,
       updated_at = NOW()`,
    [guildId, channelId || null]
  );
}

async function setConfessChannel(guildId, channelId) {
  await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, confess_channel_id, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       confess_channel_id = EXCLUDED.confess_channel_id,
       updated_at = NOW()`,
    [guildId, channelId || null]
  );
}

async function setQotdChannel(guildId, channelId) {
  await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, qotd_channel_id, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       qotd_channel_id = EXCLUDED.qotd_channel_id,
       updated_at = NOW()`,
    [guildId, channelId || null]
  );
}

async function setWordchainChannel(guildId, channelId) {
  await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, wordchain_channel_id, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       wordchain_channel_id = EXCLUDED.wordchain_channel_id,
       updated_at = NOW()`,
    [guildId, channelId || null]
  );
}

async function setAnniversaryChannel(guildId, channelId) {
  await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, anniversary_channel_id, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       anniversary_channel_id = EXCLUDED.anniversary_channel_id,
       updated_at = NOW()`,
    [guildId, channelId || null]
  );
}

async function setXpBonuses(guildId, { weekendDoubleXp, ggRewardsEnabled } = {}) {
  const existing = await getGuildSettings(guildId);
  const nextWeekend = typeof weekendDoubleXp === 'boolean' ? weekendDoubleXp : Boolean(existing?.weekend_double_xp);
  const nextGg = typeof ggRewardsEnabled === 'boolean' ? ggRewardsEnabled : Boolean(existing?.gg_rewards_enabled);
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, weekend_double_xp, gg_rewards_enabled, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       weekend_double_xp = EXCLUDED.weekend_double_xp,
       gg_rewards_enabled = EXCLUDED.gg_rewards_enabled,
       updated_at = NOW()
     RETURNING weekend_double_xp, gg_rewards_enabled`,
    [guildId, nextWeekend, nextGg]
  );
  return res.rows[0];
}

// --- Anonymous Confessions ---
async function createConfession(guildId, authorId, channelId, messageId, content) {
  const res = await query(
    `INSERT INTO discord_bot.confessions (guild_id, author_id, channel_id, message_id, content)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, guild_id, author_id, channel_id, message_id, content, created_at`,
    [guildId, authorId, channelId, messageId || null, String(content || '').slice(0, 1000)]
  );
  return res.rows[0];
}

async function setConfessionMessageId(id, messageId) {
  await query(
    `UPDATE discord_bot.confessions SET message_id = $2 WHERE id = $1`,
    [id, messageId]
  );
}

async function getConfession(guildId, id) {
  const res = await query(
    `SELECT id, guild_id, author_id, channel_id, message_id, content, created_at
     FROM discord_bot.confessions
     WHERE guild_id = $1 AND id = $2`,
    [guildId, id]
  );
  return res.rows[0] || null;
}

// --- Word Chain ---
async function getWordchainState(guildId) {
  const res = await query(
    `SELECT last_word, last_user_id, streak, best_streak, used_words
     FROM discord_bot.wordchain_state
     WHERE guild_id = $1`,
    [guildId]
  );
  const row = res.rows[0];
  if (!row) {
    return { lastWord: null, lastUserId: null, streak: 0, bestStreak: 0, usedWords: [] };
  }
  return {
    lastWord: row.last_word || null,
    lastUserId: row.last_user_id || null,
    streak: Number(row.streak) || 0,
    bestStreak: Number(row.best_streak) || 0,
    usedWords: Array.isArray(row.used_words) ? row.used_words : [],
  };
}

async function saveWordchainState(guildId, { lastWord, lastUserId, streak, bestStreak, usedWords }) {
  const words = Array.isArray(usedWords) ? usedWords.slice(-300) : [];
  await query(
    `INSERT INTO discord_bot.wordchain_state (guild_id, last_word, last_user_id, streak, best_streak, used_words, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       last_word = EXCLUDED.last_word,
       last_user_id = EXCLUDED.last_user_id,
       streak = EXCLUDED.streak,
       best_streak = EXCLUDED.best_streak,
       used_words = EXCLUDED.used_words,
       updated_at = NOW()`,
    [guildId, lastWord || null, lastUserId || null, Math.max(0, Number(streak) || 0), Math.max(0, Number(bestStreak) || 0), JSON.stringify(words)]
  );
}

// --- Reputations ---
async function getReputation(guildId, userId) {
  const res = await query(
    `SELECT rep_count, last_given_at
     FROM discord_bot.reputations
     WHERE guild_id = $1 AND user_id = $2`,
    [guildId, userId]
  );
  const row = res.rows[0];
  return {
    repCount: Number(row?.rep_count) || 0,
    lastGivenAt: row?.last_given_at ? new Date(row.last_given_at) : null,
  };
}

async function giveReputation(guildId, giverId, receiverId, cooldownMs = 12 * 3600_000) {
  const giver = await getReputation(guildId, giverId);
  const now = Date.now();
  if (giver.lastGivenAt) {
    const nextAt = giver.lastGivenAt.getTime() + cooldownMs;
    if (now < nextAt) {
      return { ok: false, retryAtMs: nextAt };
    }
  }

  await query(
    `INSERT INTO discord_bot.reputations (guild_id, user_id, rep_count, last_given_at)
     VALUES ($1, $2, 0, NOW())
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       last_given_at = NOW()`,
    [guildId, giverId]
  );

  const res = await query(
    `INSERT INTO discord_bot.reputations (guild_id, user_id, rep_count, last_given_at)
     VALUES ($1, $2, 1, NULL)
     ON CONFLICT (guild_id, user_id) DO UPDATE SET
       rep_count = discord_bot.reputations.rep_count + 1
     RETURNING rep_count`,
    [guildId, receiverId]
  );
  return { ok: true, repCount: Number(res.rows[0]?.rep_count) || 1 };
}

async function getTopReputations(guildId, limit = 10) {
  const res = await query(
    `SELECT user_id, rep_count
     FROM discord_bot.reputations
     WHERE guild_id = $1 AND rep_count > 0
     ORDER BY rep_count DESC
     LIMIT $2`,
    [guildId, Math.min(25, Math.max(1, limit))]
  );
  return res.rows.map((r) => ({ userId: r.user_id, repCount: Number(r.rep_count) || 0 }));
}

// --- Marriages ---
async function getMarriage(guildId, userId) {
  const res = await query(
    `SELECT user_a, user_b, married_at
     FROM discord_bot.marriages
     WHERE guild_id = $1 AND (user_a = $2 OR user_b = $2)
     LIMIT 1`,
    [guildId, userId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    partnerId: row.user_a === userId ? row.user_b : row.user_a,
    marriedAt: new Date(row.married_at),
  };
}

async function createMarriage(guildId, userId1, userId2) {
  const existing1 = await getMarriage(guildId, userId1);
  if (existing1) return { ok: false, error: `<@${userId1}> is already married.` };
  const existing2 = await getMarriage(guildId, userId2);
  if (existing2) return { ok: false, error: `<@${userId2}> is already married.` };

  const [userA, userB] = [userId1, userId2].sort();
  const res = await query(
    `INSERT INTO discord_bot.marriages (guild_id, user_a, user_b, married_at)
     VALUES ($1, $2, $3, NOW())
     RETURNING married_at`,
    [guildId, userA, userB]
  );
  return { ok: true, marriedAt: new Date(res.rows[0].married_at) };
}

async function deleteMarriage(guildId, userId) {
  const res = await query(
    `DELETE FROM discord_bot.marriages
     WHERE guild_id = $1 AND (user_a = $2 OR user_b = $2)
     RETURNING user_a, user_b`,
    [guildId, userId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return row.user_a === userId ? row.user_b : row.user_a;
}

// --- QOTD & Anniversary Scheduler Queries ---
async function getQotdGuildsDue(todayWib) {
  const res = await query(
    `SELECT guild_id, qotd_channel_id
     FROM discord_bot.guild_settings
     WHERE qotd_channel_id IS NOT NULL
       AND (qotd_last_posted_date IS NULL OR qotd_last_posted_date <> $1)`,
    [todayWib]
  );
  return res.rows;
}

async function markQotdPosted(guildId, todayWib) {
  await query(
    `UPDATE discord_bot.guild_settings SET qotd_last_posted_date = $2, updated_at = NOW() WHERE guild_id = $1`,
    [guildId, todayWib]
  );
}

async function getAnniversaryGuildsDue(todayWib) {
  const res = await query(
    `SELECT guild_id, anniversary_channel_id
     FROM discord_bot.guild_settings
     WHERE anniversary_channel_id IS NOT NULL
       AND (anniversary_last_date IS NULL OR anniversary_last_date <> $1)`,
    [todayWib]
  );
  return res.rows;
}

async function markAnniversaryPosted(guildId, todayWib) {
  await query(
    `UPDATE discord_bot.guild_settings SET anniversary_last_date = $2, updated_at = NOW() WHERE guild_id = $1`,
    [guildId, todayWib]
  );
}

// --- Mini-Game Stats & Streaks ---
async function recordGameResult(guildId, userId, gameType, won) {
  const safeType = String(gameType || 'general').toLowerCase().slice(0, 24);
  if (won) {
    const res = await query(
      `INSERT INTO discord_bot.game_stats (guild_id, user_id, game_type, wins, losses, current_streak, best_streak, updated_at)
       VALUES ($1, $2, $3, 1, 0, 1, 1, NOW())
       ON CONFLICT (guild_id, user_id, game_type) DO UPDATE SET
         wins = discord_bot.game_stats.wins + 1,
         current_streak = discord_bot.game_stats.current_streak + 1,
         best_streak = GREATEST(discord_bot.game_stats.best_streak, discord_bot.game_stats.current_streak + 1),
         updated_at = NOW()
       RETURNING wins, losses, current_streak, best_streak`,
      [guildId, userId, safeType]
    );
    const r = res.rows[0];
    return {
      wins: Number(r.wins) || 1,
      losses: Number(r.losses) || 0,
      currentStreak: Number(r.current_streak) || 1,
      bestStreak: Number(r.best_streak) || 1,
    };
  }

  const res = await query(
    `INSERT INTO discord_bot.game_stats (guild_id, user_id, game_type, wins, losses, current_streak, best_streak, updated_at)
     VALUES ($1, $2, $3, 0, 1, 0, 0, NOW())
     ON CONFLICT (guild_id, user_id, game_type) DO UPDATE SET
       losses = discord_bot.game_stats.losses + 1,
       current_streak = 0,
       updated_at = NOW()
     RETURNING wins, losses, current_streak, best_streak`,
    [guildId, userId, safeType]
  );
  const r = res.rows[0];
  return {
    wins: Number(r.wins) || 0,
    losses: Number(r.losses) || 1,
    currentStreak: Number(r.current_streak) || 0,
    bestStreak: Number(r.best_streak) || 0,
  };
}

async function getUserGameStats(guildId, userId) {
  const res = await query(
    `SELECT game_type, wins, losses, current_streak, best_streak
     FROM discord_bot.game_stats
     WHERE guild_id = $1 AND user_id = $2
     ORDER BY wins DESC, best_streak DESC`,
    [guildId, userId]
  );
  return res.rows.map((r) => ({
    gameType: r.game_type,
    wins: Number(r.wins) || 0,
    losses: Number(r.losses) || 0,
    currentStreak: Number(r.current_streak) || 0,
    bestStreak: Number(r.best_streak) || 0,
  }));
}

async function getGameLeaderboard(guildId, gameType = 'all', limit = 10) {
  const safeLimit = Math.min(20, Math.max(1, Number(limit) || 10));
  if (!gameType || gameType === 'all') {
    const res = await query(
      `SELECT user_id,
              SUM(wins)::int AS wins,
              SUM(losses)::int AS losses,
              MAX(best_streak)::int AS best_streak,
              MAX(current_streak)::int AS current_streak
       FROM discord_bot.game_stats
       WHERE guild_id = $1
       GROUP BY user_id
       HAVING SUM(wins) > 0
       ORDER BY wins DESC, best_streak DESC
       LIMIT $2`,
      [guildId, safeLimit]
    );
    return res.rows.map((r) => ({
      userId: r.user_id,
      wins: Number(r.wins) || 0,
      losses: Number(r.losses) || 0,
      bestStreak: Number(r.best_streak) || 0,
      currentStreak: Number(r.current_streak) || 0,
    }));
  }

  const res = await query(
    `SELECT user_id, wins, losses, best_streak, current_streak
     FROM discord_bot.game_stats
     WHERE guild_id = $1 AND game_type = $2 AND wins > 0
     ORDER BY wins DESC, best_streak DESC
     LIMIT $3`,
    [guildId, String(gameType).toLowerCase(), safeLimit]
  );
  return res.rows.map((r) => ({
    userId: r.user_id,
    wins: Number(r.wins) || 0,
    losses: Number(r.losses) || 0,
    bestStreak: Number(r.best_streak) || 0,
    currentStreak: Number(r.current_streak) || 0,
  }));
}

module.exports = {
  DAILY_STREAK_REWARDS,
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
  setGoodbyeChannel,
  disableGoodbyeChannel,
  setAuditLogChannel,
  disableAuditLogChannel,
  setLogCategoryChannel,
  clearLogCategoryChannel,
  setLogCategoryEnabled,
  addLogIgnoredChannel,
  removeLogIgnoredChannel,
  createModCase,
  setAutoRole,
  disableAutoRole,
  setStarboardConfig,
  disableStarboard,
  getStarboardEntry,
  upsertStarboardEntry,
  setAutomodAntiInvite,
  setAutomodFlood,
  setAutomodMaxMentions,
  addAutomodBadWord,
  removeAutomodBadWord,
  setTicketConfig,
  getOpenTicketByUser,
  getTicket,
  createTicket,
  closeTicketRecord,
  createReminder,
  getUserReminders,
  cancelReminder,
  getDueReminders,
  markReminderSent,
  setTag,
  deleteTag,
  getTag,
  getTags,
  addSelfRole,
  removeSelfRole,
  getSelfRoles,
  isSelfRole,
  setRolePersistEnabled,
  addAutorole,
  removeAutorole,
  getAutoroles,
  schedulePendingAutorole,
  getDuePendingAutoroles,
  deletePendingAutorole,
  savePersistedRoles,
  getPersistedRoles,
  clearPersistedRoles,
  addHighlight,
  removeHighlight,
  clearUserHighlights,
  getUserHighlights,
  getGuildHighlights,
  createTempBan,
  getDueTempBans,
  markTempBanUnbanned,
  createAutoMessage,
  getAutoMessages,
  deleteAutoMessage,
  getDueAutoMessages,
  advanceAutoMessage,
  addVoiceXp,
  getVoiceXpGuildIds,
  setSuggestChannel,
  setCountingChannel,
  setWarnEscalation,
  setHoneypotConfig,
  setBoosterConfig,
  setBirthdayChannel,
  setWeeklyRecapConfig,
  setVoiceXpEnabled,
  setAiChatterEnabled,
  setChatterMode,
  setDefaultMusicVolume,
  setMusicRequestChannel,
  createSuggestion,
  setSuggestionMessageId,
  getSuggestion,
  toggleSuggestionVote,
  reviewSuggestion,
  getCountingState,
  saveCountingState,
  setBirthday,
  removeBirthday,
  getBirthday,
  getUpcomingBirthdays,
  getDueBirthdays,
  markBirthdayWished,
  getWeeklyTopChatters,
  resetWeeklyMessages,
  getGuildsDueWeeklyRecap,
  markWeeklyRecapDone,
  setReportChannel,
  setConfessChannel,
  setQotdChannel,
  setWordchainChannel,
  setAnniversaryChannel,
  setXpBonuses,
  createConfession,
  setConfessionMessageId,
  getConfession,
  getWordchainState,
  saveWordchainState,
  getReputation,
  giveReputation,
  getTopReputations,
  getMarriage,
  createMarriage,
  deleteMarriage,
  getQotdGuildsDue,
  markQotdPosted,
  getAnniversaryGuildsDue,
  markAnniversaryPosted,
  recordGameResult,
  getUserGameStats,
  getGameLeaderboard,
  getModCase,
  getModCasesByTarget,
  getRecentModCases,
  updateModCaseReason,
  setLogVoiceMediaEnabled,
  setLevelUpChannel,
  setXpBoost,
  clearXpBoost,
  resetUserDaily,
  clearGuildChannelReferences,
  replaceGuildChannelReferences,
  upsertMessageSnapshot,
  upsertMessageSnapshotsBatch,
  getMessageSnapshot,
  getMessageSnapshots,
  deleteMessageSnapshot,
  pruneOldMessageSnapshots,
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
  adjustUserXp,
  setUserXp,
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
