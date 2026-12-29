'use strict';

const { Events } = require('discord.js');
const { logRoleEvent } = require('../features/auditLog');

module.exports = {
  name: Events.GuildRoleDelete,

  async execute(role) {
    await logRoleEvent('delete', role);
  },
};
