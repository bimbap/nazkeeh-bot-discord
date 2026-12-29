'use strict';

const { Events } = require('discord.js');
const { logRoleEvent } = require('../features/auditLog');

module.exports = {
  name: Events.GuildRoleUpdate,

  async execute(oldRole, newRole) {
    await logRoleEvent('update', newRole, oldRole);
  },
};
