'use strict';

const { Events } = require('discord.js');
const { recordDeletedMessage } = require('../features/snipe');
const { logMessageDelete } = require('../features/auditLog');
const { evictMessageCache, hydrateMessage } = require('../features/messageCache');

module.exports = {
  name: Events.MessageDelete,

  async execute(message) {
    if (!message?.guild) return;
    if (message.author?.bot && !message.webhookId) return;
    const snap = await hydrateMessage(message);
    if (snap && !message.author?.bot) {
      recordDeletedMessage(
        !message.content && snap.content
          ? { ...message, content: snap.content, author: message.author || { tag: snap.authorTag, displayAvatarURL: () => snap.authorAvatar } }
          : message
      );
    }
    await logMessageDelete(message, snap);
    evictMessageCache(message.id);
  },
};
