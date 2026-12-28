'use strict';

const SNIPE_TTL_MS = 2 * 60_000;
const MAX_CHANNELS = 500;
const deletedSnipes = new Map();
const editedSnipes = new Map();

function prune(map, now = Date.now()) {
  for (const [key, entry] of map.entries()) {
    if (entry.expiresAt <= now) map.delete(key);
  }
  while (map.size >= MAX_CHANNELS) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

function recordDeletedMessage(message) {
  if (!message?.channelId || message.author?.bot) return;
  const content = String(message.content || '').trim();
  const attachment = message.attachments?.first()?.url || null;
  if (!content && !attachment) return;
  const now = Date.now();
  prune(deletedSnipes, now);
  deletedSnipes.set(message.channelId, {
    authorTag: message.author?.tag || 'Unknown',
    authorAvatar: message.author?.displayAvatarURL?.({ size: 128 }) || null,
    content: content.slice(0, 1500),
    attachment,
    timestamp: now,
    expiresAt: now + SNIPE_TTL_MS,
  });
}

function recordEditedMessage(oldMessage, newMessage) {
  if (!newMessage?.channelId || newMessage.author?.bot) return;
  const before = String(oldMessage?.content || '').trim();
  const after = String(newMessage?.content || '').trim();
  if (!before || !after || before === after) return;
  const now = Date.now();
  prune(editedSnipes, now);
  editedSnipes.set(newMessage.channelId, {
    authorTag: newMessage.author?.tag || 'Unknown',
    authorAvatar: newMessage.author?.displayAvatarURL?.({ size: 128 }) || null,
    before: before.slice(0, 900),
    after: after.slice(0, 900),
    jumpUrl: newMessage.url || null,
    timestamp: now,
    expiresAt: now + SNIPE_TTL_MS,
  });
}

function getDeletedSnipe(channelId) {
  const entry = deletedSnipes.get(channelId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    deletedSnipes.delete(channelId);
    return null;
  }
  return entry;
}

function getEditedSnipe(channelId) {
  const entry = editedSnipes.get(channelId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    editedSnipes.delete(channelId);
    return null;
  }
  return entry;
}

function clearSnipes() {
  deletedSnipes.clear();
  editedSnipes.clear();
}

module.exports = {
  recordDeletedMessage,
  recordEditedMessage,
  getDeletedSnipe,
  getEditedSnipe,
  clearSnipes,
};
