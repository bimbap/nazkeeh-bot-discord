'use strict';

const { Events } = require('discord.js');
const { logGuildUpdate } = require('../features/auditLog');

module.exports = {
  name: Events.GuildUpdate,

  async execute(oldGuild, newGuild) {
    await logGuildUpdate(oldGuild, newGuild);
  },
};
