'use strict';

const { Events } = require('discord.js');
const { recordEditedMessage } = require('../features/snipe');
const { logMessageEdit } = require('../features/auditLog');
const { cacheMessage, hydrateMessage } = require('../features/messageCache');

module.exports = {
  name: Events.MessageUpdate,

  async execute(oldMessage, newMessage) {
    if (newMessage?.partial) {
      await newMessage.fetch().catch(() => null);
    }
    if (!newMessage?.guild || newMessage.author?.bot) return;

    const oldSnap = await hydrateMessage(oldMessage);
    const beforeText = oldMessage?.content ?? oldSnap?.content ?? null;
    const afterText = newMessage.content ?? '';

    // Suppress phantom embed-unfurl edits where visible text did not change
    if (beforeText !== null && beforeText === afterText) return;

    cacheMessage(newMessage);
    recordEditedMessage(
      beforeText !== null && !oldMessage.content
        ? { ...oldMessage, content: beforeText, author: oldMessage.author || newMessage.author }
        : oldMessage,
      newMessage
    );
    await logMessageEdit(oldMessage, newMessage, oldSnap);
  },
};
