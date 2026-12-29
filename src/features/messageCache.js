'use strict';

const {
  deleteMessageSnapshot,
  getMessageSnapshot,
  getMessageSnapshots,
  pruneOldMessageSnapshots,
  upsertMessageSnapshotsBatch,
} = require('../db/repository');

const MAX_RAM_ENTRIES = 2500;
const FLUSH_INTERVAL_MS = 2_000;
const FLUSH_BATCH_LIMIT = 50;
const PRUNE_INTERVAL_MS = 6 * 3600_000;
const PRUNE_INITIAL_DELAY_MS = 60_000;

const ramCache = new Map();
const pendingDbWrites = new Map();
let flushTimer = null;
let pruneTimerStarted = false;

function formatAuthorTag(user) {
  if (!user) return 'Unknown';
  if (user.tag && user.tag !== `${user.username}#0`) return user.tag;
  return user.username || 'Unknown';
}

function extractAttachments(message) {
  if (!message?.attachments?.size) return [];
  return [...message.attachments.values()].slice(0, 5).map((a) => ({
    name: a.name || 'attachment',
    url: a.url || '',
    contentType: a.contentType || null,
  }));
}

function extractEmbeds(message) {
  if (!Array.isArray(message?.embeds) || message.embeds.length === 0) return [];
  return message.embeds
    .slice(0, 3)
    .map((e) => {
      const fields = Array.isArray(e?.fields)
        ? e.fields
            .slice(0, 4)
            .map((f) => ({
              name: f?.name ? String(f.name).slice(0, 80) : '',
              value: f?.value ? String(f.value).slice(0, 140) : '',
            }))
            .filter((f) => f.name || f.value)
        : [];
      return {
        type: 'embed',
        author: e?.author?.name ? String(e.author.name).slice(0, 80) : null,
        title: e?.title ? String(e.title).slice(0, 120) : null,
        description: e?.description ? String(e.description).slice(0, 250) : null,
        fields,
        footer: e?.footer?.text ? String(e.footer.text).slice(0, 100) : null,
        image: e?.image?.url || e?.thumbnail?.url || null,
        url: e?.url ? String(e.url) : null,
      };
    })
    .filter((e) => e.author || e.title || e.description || e.fields.length > 0 || e.footer || e.image);
}

function extractV2Text(message) {
  const root = message?.components;
  if (!Array.isArray(root) || root.length === 0) return '';
  const chunks = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.content === 'string' && node.content.trim()) {
      chunks.push(node.content.trim());
    }
    if (Array.isArray(node.components)) {
      for (const child of node.components) visit(child);
    }
    if (node.accessory) visit(node.accessory);
  };
  for (const top of root) visit(top);
  return chunks.join('\n').slice(0, 1000);
}

function splitStoredAttachments(rawItems) {
  const list = Array.isArray(rawItems) ? rawItems : [];
  const attachments = list.filter((i) => i?.type !== 'embed' && i?.type !== 'v2' && i?.type !== 'meta');
  const embeds = list.filter((i) => i?.type === 'embed');
  const v2Entry = list.find((i) => i?.type === 'v2' && typeof i.text === 'string');
  const metaEntry = list.find((i) => i?.type === 'meta');
  const v2Text = v2Entry ? v2Entry.text : '';
  const isBot = Boolean(metaEntry?.isBot);
  return { attachments, embeds, v2Text, isBot };
}

function setRamEntry(snapshot) {
  if (!snapshot?.messageId) return;
  if (ramCache.has(snapshot.messageId)) {
    ramCache.delete(snapshot.messageId);
  }
  ramCache.set(snapshot.messageId, snapshot);
  while (ramCache.size > MAX_RAM_ENTRIES) {
    const oldestKey = ramCache.keys().next().value;
    ramCache.delete(oldestKey);
  }
}

function rowToSnapshot(row) {
  if (!row) return null;
  const createdMs = row.created_at ? new Date(row.created_at).getTime() : null;
  const { attachments, embeds, v2Text, isBot } = splitStoredAttachments(row.attachments);
  return {
    messageId: String(row.message_id),
    guildId: String(row.guild_id),
    channelId: String(row.channel_id),
    authorId: row.author_id ? String(row.author_id) : null,
    authorTag: row.author_tag || 'Unknown',
    authorAvatar: row.author_avatar || null,
    isBot,
    content: typeof row.content === 'string' ? row.content : '',
    v2Text,
    attachments,
    embeds,
    createdTimestamp: Number.isFinite(createdMs) ? createdMs : null,
  };
}

async function flushPendingMessageWrites() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (pendingDbWrites.size === 0) return 0;
  const batch = [...pendingDbWrites.values()];
  pendingDbWrites.clear();
  try {
    return await upsertMessageSnapshotsBatch(batch);
  } catch {
    return 0;
  }
}

function scheduleDbFlush() {
  if (pendingDbWrites.size >= FLUSH_BATCH_LIMIT) {
    void flushPendingMessageWrites();
    return;
  }
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushPendingMessageWrites();
  }, FLUSH_INTERVAL_MS);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

function cacheMessage(message) {
  if (!message?.id || !message?.guild?.id || !message?.author) return null;
  const attachments = extractAttachments(message);
  const embeds = extractEmbeds(message);
  const v2Text = extractV2Text(message);
  const snapshot = {
    messageId: String(message.id),
    guildId: String(message.guild.id),
    channelId: String(message.channel?.id || message.channelId || ''),
    authorId: String(message.author.id),
    authorTag: formatAuthorTag(message.author),
    authorAvatar: message.author.displayAvatarURL?.({ size: 256 }) || null,
    isBot: Boolean(message.author.bot),
    content: typeof message.content === 'string' ? message.content.slice(0, 2000) : '',
    v2Text,
    attachments,
    embeds,
    createdTimestamp: message.createdTimestamp || Date.now(),
  };
  const storedItems = [...attachments, ...embeds];
  if (v2Text) storedItems.push({ type: 'v2', text: v2Text });
  if (snapshot.isBot) storedItems.push({ type: 'meta', isBot: true });
  setRamEntry(snapshot);
  pendingDbWrites.set(snapshot.messageId, {
    ...snapshot,
    attachments: storedItems,
  });
  scheduleDbFlush();
  return snapshot;
}

function mergeWithLive(message, cached, fromCache) {
  const liveAttachments = extractAttachments(message);
  const liveEmbeds = extractEmbeds(message);
  const liveV2Text = extractV2Text(message);
  const authorId = message?.author?.id || cached?.authorId || null;
  const authorTag = message?.author
    ? formatAuthorTag(message.author)
    : (cached?.authorTag || 'Unknown');
  const authorAvatar = message?.author?.displayAvatarURL?.({ size: 256 }) || cached?.authorAvatar || null;
  const isBot = Boolean(message?.author?.bot ?? cached?.isBot);
  const hasLiveContent = typeof message?.content === 'string' && message.content.length > 0;
  const content = hasLiveContent ? message.content : (cached?.content ?? null);
  const v2Text = liveV2Text || cached?.v2Text || '';
  const attachments = liveAttachments.length > 0 ? liveAttachments : (cached?.attachments || []);
  const embeds = liveEmbeds.length > 0 ? liveEmbeds : (cached?.embeds || []);
  const createdTimestamp = message?.createdTimestamp || cached?.createdTimestamp || null;

  if (!authorId && content === null && !v2Text && attachments.length === 0 && embeds.length === 0) return null;
  return {
    messageId: String(message?.id || cached?.messageId || ''),
    guildId: String(message?.guild?.id || cached?.guildId || ''),
    channelId: String(message?.channel?.id || message?.channelId || cached?.channelId || ''),
    authorId,
    authorTag,
    authorAvatar,
    isBot,
    content,
    v2Text,
    attachments,
    embeds,
    createdTimestamp,
    fromCache,
  };
}

async function hydrateMessage(message) {
  if (!message?.id) return null;
  const id = String(message.id);
  const ramHit = ramCache.get(id) || null;
  if (ramHit) {
    return mergeWithLive(message, ramHit, true);
  }
  const dbRow = await getMessageSnapshot(id).catch(() => null);
  const dbHit = rowToSnapshot(dbRow);
  if (dbHit) {
    setRamEntry(dbHit);
    return mergeWithLive(message, dbHit, true);
  }
  return mergeWithLive(message, null, false);
}

async function hydrateMessagesBulk(messages) {
  const result = new Map();
  if (!messages) return result;
  const list = [...messages.values()];
  const missingIds = [];

  for (const msg of list) {
    if (!msg?.id) continue;
    const id = String(msg.id);
    const ramHit = ramCache.get(id);
    if (ramHit) {
      result.set(id, mergeWithLive(msg, ramHit, true));
    } else if (!msg.author || typeof msg.content !== 'string') {
      missingIds.push(id);
    } else {
      result.set(id, mergeWithLive(msg, null, false));
    }
  }

  if (missingIds.length > 0) {
    const rows = await getMessageSnapshots(missingIds).catch(() => []);
    const byId = new Map(rows.map((r) => [String(r.message_id), rowToSnapshot(r)]));
    for (const msg of list) {
      if (!msg?.id) continue;
      const id = String(msg.id);
      if (result.has(id)) continue;
      const snap = byId.get(id) || null;
      if (snap) setRamEntry(snap);
      const merged = mergeWithLive(msg, snap, Boolean(snap));
      if (merged) result.set(id, merged);
    }
  }

  return result;
}

function evictMessageCache(messageId) {
  if (!messageId) return;
  const id = String(messageId);
  ramCache.delete(id);
  pendingDbWrites.delete(id);
  deleteMessageSnapshot(id).catch(() => {});
}

function getRamCacheSize() {
  return ramCache.size;
}

function startMessageCachePruner() {
  if (pruneTimerStarted) return;
  pruneTimerStarted = true;
  const initial = setTimeout(() => {
    pruneOldMessageSnapshots(7).catch(() => {});
  }, PRUNE_INITIAL_DELAY_MS);
  if (typeof initial.unref === 'function') initial.unref();

  const timer = setInterval(() => {
    pruneOldMessageSnapshots(7).catch(() => {});
  }, PRUNE_INTERVAL_MS);
  if (typeof timer.unref === 'function') timer.unref();
}

module.exports = {
  MAX_RAM_ENTRIES,
  cacheMessage,
  evictMessageCache,
  extractAttachments,
  extractEmbeds,
  extractV2Text,
  flushPendingMessageWrites,
  getRamCacheSize,
  hydrateMessage,
  hydrateMessagesBulk,
  startMessageCachePruner,
};
