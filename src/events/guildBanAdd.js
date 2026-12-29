'use strict';

const { Events } = require('discord.js');
const { logBanChange } = require('../features/auditLog');

module.exports = {
  name: Events.GuildBanAdd,

  async execute(ban) {
    await logBanChange(ban, true);
  },
};
