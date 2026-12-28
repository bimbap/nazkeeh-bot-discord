'use strict';

const { getCustomReplies, getGuildSettings } = require('../db/repository');

const CACHE_TTL_MS = 30_000;
const settingsCache = new Map();
const repliesCache = new Map();

async function getCachedGuildSettings(guildId) {
  const now = Date.now();
  const entry = settingsCache.get(guildId);
  if (entry && entry.expiresAt > now) {
    return entry.value;
  }
  const value = await getGuildSettings(guildId);
  settingsCache.set(guildId, { value, expiresAt: now + CACHE_TTL_MS });
  return value;
}

async function getCachedCustomReplies(guildId) {
  const now = Date.now();
  const entry = repliesCache.get(guildId);
  if (entry && entry.expiresAt > now) {
    return entry.value;
  }
  const value = await getCustomReplies(guildId);
  repliesCache.set(guildId, { value, expiresAt: now + CACHE_TTL_MS });
  return value;
}

function invalidateChatterCache(guildId) {
  settingsCache.delete(guildId);
  repliesCache.delete(guildId);
}

module.exports = {
  getCachedGuildSettings,
  getCachedCustomReplies,
  invalidateChatterCache,
};
