'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { logModAction, markInternalBotDelete } = require('./auditLog');
const { COLORS } = require('../ui/v2');

const INVITE_REGEX = /(?:https?:\/\/)?(?:www\.)?(?:discord\.(?:gg|io|me|li)|discordapp\.com\/invite|discord\.com\/invite)\/[a-zA-Z0-9-]+/i;
const MAX_BUCKETS = 5000;
const floodBuckets = new Map();
const floodNoticeCooldowns = new Map();

function pruneFloodMaps(now, windowMs) {
  if (floodBuckets.size > MAX_BUCKETS) {
    for (const [key, timestamps] of floodBuckets.entries()) {
      const latest = timestamps[timestamps.length - 1] || 0;
      if (now - latest > windowMs * 2) floodBuckets.delete(key);
    }
  }
  if (floodNoticeCooldowns.size > MAX_BUCKETS) {
    for (const [key, expiresAt] of floodNoticeCooldowns.entries()) {
      if (expiresAt <= now) floodNoticeCooldowns.delete(key);
    }
  }
}

function evaluateFlood(guildId, userId, settings, now = Date.now()) {
  const limit = Number(settings?.automod_flood_limit) || 0;
  if (limit <= 0) {
    return { triggered: false, count: 0, limit: 0, windowSec: 0, timeoutMin: 0 };
  }

  const windowSec = Math.min(30, Math.max(2, Number(settings?.automod_flood_window_sec) || 5));
  const timeoutMin = Math.min(60, Math.max(0, Number(settings?.automod_flood_timeout_min) || 0));
  const windowMs = windowSec * 1000;
  const key = `${guildId}:${userId}`;

  const prev = floodBuckets.get(key) || [];
  const recent = prev.filter((ts) => now - ts <= windowMs);
  recent.push(now);
  const maxKeep = limit * 2;
  if (recent.length > maxKeep) recent.splice(0, recent.length - maxKeep);

  floodBuckets.set(key, recent);
  pruneFloodMaps(now, windowMs);

  return {
    triggered: recent.length >= limit,
    count: recent.length,
    limit,
    windowSec,
    timeoutMin,
  };
}

function resetFloodTracker() {
  floodBuckets.clear();
  floodNoticeCooldowns.clear();
}

function evaluateAutomod(message, settings) {
  if (!settings) return { triggered: false, rule: null, detail: null };
  const content = String(message?.content || '');
  if (!content) return { triggered: false, rule: null, detail: null };

  if (settings.automod_anti_invite && INVITE_REGEX.test(content)) {
    return { triggered: true, rule: 'Invite Link', detail: 'Discord invite link blocked' };
  }

  const maxMentions = Number(settings.automod_max_mentions) || 0;
  if (maxMentions > 0) {
    const userMentions = message.mentions?.users?.size || 0;
    const roleMentions = message.mentions?.roles?.size || 0;
    const total = userMentions + roleMentions;
    if (total > maxMentions) {
      return {
        triggered: true,
        rule: 'Mass Mention',
        detail: `${total} mentions (limit ${maxMentions})`,
      };
    }
  }

  const badWords = Array.isArray(settings.automod_bad_words) ? settings.automod_bad_words : [];
  if (badWords.length > 0) {
    const lower = content.toLowerCase();
    for (const raw of badWords) {
      const word = String(raw || '').trim().toLowerCase();
      if (!word) continue;
      if (lower.includes(word)) {
        return { triggered: true, rule: 'Blocked Word', detail: `Matched filter term` };
      }
    }
  }

  return { triggered: false, rule: null, detail: null };
}

async function enforceAutomod(message, settings) {
  if (!message.guild || message.author?.bot) return false;
  const perms = message.member?.permissions;
  if (
    perms?.has(PermissionFlagsBits.Administrator) ||
    perms?.has(PermissionFlagsBits.ManageMessages) ||
    perms?.has(PermissionFlagsBits.ModerateMembers)
  ) {
    return false;
  }

  const result = evaluateAutomod(message, settings);
  if (result.triggered) {
    await message.delete().catch(() => {});
    const notice = await message.channel
      .send({
        content: `${message.author} — Message removed (${result.rule}).`,
        allowedMentions: { parse: [], users: [message.author.id] },
      })
      .catch(() => null);
    if (notice) {
      setTimeout(() => {
        markInternalBotDelete(notice.id);
        notice.delete().catch(() => {});
      }, 5000).unref?.();
    }

    void logModAction(message.guild, {
      action: `Auto-Mod · ${result.rule}`,
      moderator: 'Auto-Mod',
      target: `${message.author.tag} (\`${message.author.id}\`)`,
      detail: `${result.detail} in ${message.channel}`,
      color: COLORS.WARNING,
    });
    return true;
  }

  const now = Date.now();
  const flood = evaluateFlood(message.guild.id, message.author.id, settings, now);
  if (!flood.triggered) return false;

  await message.delete().catch(() => {});

  const noticeKey = `${message.guild.id}:${message.author.id}`;
  if (now >= (floodNoticeCooldowns.get(noticeKey) || 0)) {
    const windowMs = flood.windowSec * 1000;
    floodNoticeCooldowns.set(noticeKey, now + windowMs);

    let appliedTimeout = false;
    if (flood.timeoutMin > 0 && message.member?.moderatable) {
      await message.member
        .timeout(flood.timeoutMin * 60_000, `Auto-Mod anti-spam (${flood.count} msgs/${flood.windowSec}s)`)
        .then(() => {
          appliedTimeout = true;
        })
        .catch(() => {});
    }

    const timeoutNote = appliedTimeout ? ` Timed out for \`${flood.timeoutMin}m\`.` : '';
    const notice = await message.channel
      .send({
        content: `${message.author} — Slow down (anti-spam).${timeoutNote}`,
        allowedMentions: { parse: [], users: [message.author.id] },
      })
      .catch(() => null);
    if (notice) {
      setTimeout(() => {
        markInternalBotDelete(notice.id);
        notice.delete().catch(() => {});
      }, 5000).unref?.();
    }

    void logModAction(message.guild, {
      action: 'Auto-Mod · Anti-Spam',
      moderator: 'Auto-Mod',
      target: `${message.author.tag} (\`${message.author.id}\`)`,
      detail: `${flood.count} msgs / ${flood.windowSec}s in ${message.channel}${appliedTimeout ? ` · timeout ${flood.timeoutMin}m` : ''}`,
      color: COLORS.WARNING,
    });
  }
  return true;
}

module.exports = {
  evaluateAutomod,
  evaluateFlood,
  resetFloodTracker,
  enforceAutomod,
};
