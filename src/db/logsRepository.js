'use strict';

const { query } = require('./pool');

async function getModCase(guildId, caseNumber) {
  const num = Number.parseInt(caseNumber, 10);
  if (!guildId || !Number.isFinite(num) || num <= 0) return null;
  const res = await query(
    `SELECT id, guild_id, case_number, action, moderator_id, target_id, reason, duration, created_at
     FROM discord_bot.mod_cases
     WHERE guild_id = $1 AND case_number = $2`,
    [String(guildId), num]
  );
  return res.rows[0] || null;
}

async function getModCasesByTarget(guildId, targetId, limit = 10) {
  if (!guildId || !targetId) return [];
  const lim = Math.min(25, Math.max(1, Math.floor(Number(limit) || 10)));
  const res = await query(
    `SELECT id, guild_id, case_number, action, moderator_id, target_id, reason, duration, created_at
     FROM discord_bot.mod_cases
     WHERE guild_id = $1 AND target_id = $2
     ORDER BY case_number DESC
     LIMIT $3`,
    [String(guildId), String(targetId), lim]
  );
  return res.rows;
}

async function getRecentModCases(guildId, limit = 10) {
  if (!guildId) return [];
  const lim = Math.min(25, Math.max(1, Math.floor(Number(limit) || 10)));
  const res = await query(
    `SELECT id, guild_id, case_number, action, moderator_id, target_id, reason, duration, created_at
     FROM discord_bot.mod_cases
     WHERE guild_id = $1
     ORDER BY case_number DESC
     LIMIT $2`,
    [String(guildId), lim]
  );
  return res.rows;
}

async function updateModCaseReason(guildId, caseNumber, reason) {
  const num = Number.parseInt(caseNumber, 10);
  if (!guildId || !Number.isFinite(num) || num <= 0) return null;
  const clean = String(reason || '').trim().slice(0, 500);
  if (!clean) return null;
  const res = await query(
    `UPDATE discord_bot.mod_cases
     SET reason = $3
     WHERE guild_id = $1 AND case_number = $2
     RETURNING id, guild_id, case_number, action, moderator_id, target_id, reason, duration, created_at`,
    [String(guildId), num, clean]
  );
  return res.rows[0] || null;
}

async function setLogVoiceMediaEnabled(guildId, enabled) {
  const res = await query(
    `INSERT INTO discord_bot.guild_settings (guild_id, log_voice_media_enabled, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (guild_id) DO UPDATE SET
       log_voice_media_enabled = EXCLUDED.log_voice_media_enabled,
       updated_at = NOW()
     RETURNING log_voice_media_enabled`,
    [String(guildId), Boolean(enabled)]
  );
  return Boolean(res.rows[0]?.log_voice_media_enabled);
}

async function upsertMessageSnapshot({
  messageId,
  guildId,
  channelId,
  authorId,
  authorTag,
  authorAvatar = null,
  content = '',
  attachments = [],
  createdAt = null,
}) {
  if (!messageId || !guildId || !channelId || !authorId) return null;
  await query(
    `INSERT INTO discord_bot.message_cache (
       message_id, guild_id, channel_id, author_id, author_tag, author_avatar, content, attachments, created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, COALESCE($9::timestamptz, NOW()))
     ON CONFLICT (message_id) DO UPDATE SET
       content = EXCLUDED.content,
       attachments = EXCLUDED.attachments,
       author_tag = EXCLUDED.author_tag,
       author_avatar = EXCLUDED.author_avatar`,
    [
      String(messageId),
      String(guildId),
      String(channelId),
      String(authorId),
      String(authorTag || 'Unknown').slice(0, 100),
      authorAvatar ? String(authorAvatar) : null,
      typeof content === 'string' ? content.slice(0, 2000) : '',
      JSON.stringify(Array.isArray(attachments) ? attachments.slice(0, 5) : []),
      createdAt ? new Date(createdAt).toISOString() : null,
    ]
  );
  return true;
}

async function upsertMessageSnapshotsBatch(entries) {
  const valid = (Array.isArray(entries) ? entries : []).filter(
    (e) => e?.messageId && e?.guildId && e?.channelId && e?.authorId
  );
  if (valid.length === 0) return 0;

  const params = [];
  const tuples = [];
  for (let i = 0; i < valid.length; i += 1) {
    const e = valid[i];
    const base = i * 9;
    tuples.push(
      `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}::jsonb, COALESCE($${base + 9}::timestamptz, NOW()))`
    );
    params.push(
      String(e.messageId),
      String(e.guildId),
      String(e.channelId),
      String(e.authorId),
      String(e.authorTag || 'Unknown').slice(0, 100),
      e.authorAvatar ? String(e.authorAvatar) : null,
      typeof e.content === 'string' ? e.content.slice(0, 2000) : '',
      JSON.stringify(Array.isArray(e.attachments) ? e.attachments.slice(0, 5) : []),
      e.createdTimestamp ? new Date(e.createdTimestamp).toISOString() : (e.createdAt ? new Date(e.createdAt).toISOString() : null)
    );
  }

  await query(
    `INSERT INTO discord_bot.message_cache (
       message_id, guild_id, channel_id, author_id, author_tag, author_avatar, content, attachments, created_at
     )
     VALUES ${tuples.join(', ')}
     ON CONFLICT (message_id) DO UPDATE SET
       content = EXCLUDED.content,
       attachments = EXCLUDED.attachments,
       author_tag = EXCLUDED.author_tag,
       author_avatar = EXCLUDED.author_avatar`,
    params
  );
  return valid.length;
}

async function getMessageSnapshot(messageId) {
  if (!messageId) return null;
  const res = await query(
    `SELECT message_id, guild_id, channel_id, author_id, author_tag, author_avatar, content, attachments, created_at
     FROM discord_bot.message_cache
     WHERE message_id = $1`,
    [String(messageId)]
  );
  return res.rows[0] || null;
}

async function getMessageSnapshots(messageIds) {
  const ids = Array.isArray(messageIds) ? messageIds.filter(Boolean).map(String) : [];
  if (ids.length === 0) return [];
  const res = await query(
    `SELECT message_id, guild_id, channel_id, author_id, author_tag, author_avatar, content, attachments, created_at
     FROM discord_bot.message_cache
     WHERE message_id = ANY($1::varchar[])`,
    [ids]
  );
  return res.rows;
}

async function deleteMessageSnapshot(messageId) {
  if (!messageId) return false;
  const res = await query(
    `DELETE FROM discord_bot.message_cache WHERE message_id = $1`,
    [String(messageId)]
  );
  return (res.rowCount || 0) > 0;
}

async function pruneOldMessageSnapshots(days = 7) {
  const d = Math.min(30, Math.max(1, Math.floor(Number(days) || 7)));
  const res = await query(
    `DELETE FROM discord_bot.message_cache
     WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')`,
    [d]
  );
  return res.rowCount || 0;
}

module.exports = {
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
};
