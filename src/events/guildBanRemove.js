'use strict';

const { Events } = require('discord.js');
const { logBanChange } = require('../features/auditLog');

module.exports = {
  name: Events.GuildBanRemove,

  async execute(ban) {
    await logBanChange(ban, false);
  },
};
