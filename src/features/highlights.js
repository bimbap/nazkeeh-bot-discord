'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { getGuildHighlights } = require('../db/repository');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const CACHE_TTL_MS = 60_000;
const COOLDOWN_MS = 5 * 60_000;
const ACTIVE_GRACE_MS = 5 * 60_000;
const MAX_MAP_SIZE = 5000;

const highlightCache = new Map();
const highlightCooldowns = new Map();
const recentChannelActivity = new Map();

function invalidateHighlightCache(guildId) {
  highlightCache.delete(guildId);
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesHighlightKeyword(content, keyword) {
  const text = String(content || '');
  const clean = String(keyword || '').trim().toLowerCase();
  if (!text || clean.length < 2) return false;
  const regex = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegex(clean)}(?![\\p{L}\\p{N}_])`, 'iu');
  return regex.test(text);
}

function pruneMap(map, now, ttlMs) {
  if (map.size <= MAX_MAP_SIZE) return;
  for (const [key, ts] of map.entries()) {
    if (now - ts > ttlMs) map.delete(key);
  }
}

function recordChannelActivity(channelId, userId, now = Date.now()) {
  if (!channelId || !userId) return;
  recentChannelActivity.set(`${channelId}:${userId}`, now);
  pruneMap(recentChannelActivity, now, ACTIVE_GRACE_MS * 2);
}

async function getCachedGuildHighlights(guildId) {
  const now = Date.now();
  const cached = highlightCache.get(guildId);
  if (cached && cached.expiresAt > now) return cached.rows;
  const rows = await getGuildHighlights(guildId).catch(() => []);
  highlightCache.set(guildId, { rows, expiresAt: now + CACHE_TTL_MS });
  return rows;
}

async function processHighlights(message) {
  if (!message.guild || message.author?.bot || !message.content) return 0;

  const rows = await getCachedGuildHighlights(message.guild.id);
  if (!rows || rows.length === 0) return 0;

  const now = Date.now();
  const matchedByUser = new Map();

  for (const row of rows) {
    if (row.user_id === message.author.id) continue;
    const activeAt = recentChannelActivity.get(`${message.channelId}:${row.user_id}`) || 0;
    if (now - activeAt < ACTIVE_GRACE_MS) continue;

    const cdKey = `${message.guild.id}:${row.user_id}:${row.keyword}`;
    if (now < (highlightCooldowns.get(cdKey) || 0)) continue;

    if (matchesHighlightKeyword(message.content, row.keyword)) {
      if (!matchedByUser.has(row.user_id)) matchedByUser.set(row.user_id, []);
      matchedByUser.get(row.user_id).push(row.keyword);
    }
  }

  if (matchedByUser.size === 0) return 0;

  let notified = 0;
  for (const [userId, keywords] of matchedByUser.entries()) {
    const member =
      message.guild.members.cache.get(userId) ||
      (await message.guild.members.fetch(userId).catch(() => null));
    if (!member || member.user.bot) continue;

    const canView = message.channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel);
    if (!canView) continue;

    for (const kw of keywords) {
      highlightCooldowns.set(`${message.guild.id}:${userId}:${kw}`, now + COOLDOWN_MS);
    }
    pruneMap(highlightCooldowns, now, COOLDOWN_MS * 2);

    const snippet = message.content.length > 300 ? `${message.content.slice(0, 297)}...` : message.content;
    const container = buildContainer({
      color: COLORS.GOLD,
      header: `## Highlight · #${message.channel.name}`,
      sections: [
        `**Keyword** \`${keywords.join('`, `')}\` · **From** ${message.author.tag}`,
        `${snippet}\n\n[Jump to message](${message.url})`,
      ],
      footer: `${message.guild.name} · /highlight remove to stop`,
    });

    await member
      .send({
        ...v2Payload({ container }),
        allowedMentions: { parse: [] },
      })
      .then(() => {
        notified += 1;
      })
      .catch(() => {});
  }

  return notified;
}

module.exports = {
  invalidateHighlightCache,
  matchesHighlightKeyword,
  recordChannelActivity,
  processHighlights,
};
