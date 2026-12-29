'use strict';

const { Events } = require('discord.js');
const { logInviteEvent } = require('../features/auditLog');

module.exports = {
  name: Events.InviteDelete,

  async execute(invite) {
    await logInviteEvent('delete', invite);
  },
};
