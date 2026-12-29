'use strict';

const { Events } = require('discord.js');
const { logEmojiEvent } = require('../features/auditLog');

module.exports = {
  name: Events.GuildEmojiCreate,

  async execute(emoji) {
    await logEmojiEvent('create', emoji);
  },
};
