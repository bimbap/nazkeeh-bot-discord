'use strict';

const { Events } = require('discord.js');
const { logRoleEvent } = require('../features/auditLog');

module.exports = {
  name: Events.GuildRoleCreate,

  async execute(role) {
    await logRoleEvent('create', role);
  },
};
