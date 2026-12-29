'use strict';

const { Events } = require('discord.js');
const { logEmojiEvent } = require('../features/auditLog');

module.exports = {
  name: Events.GuildEmojiDelete,

  async execute(emoji) {
    await logEmojiEvent('delete', emoji);
  },
};
