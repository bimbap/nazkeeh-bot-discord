'use strict';

const { Events } = require('discord.js');
const { logInviteEvent } = require('../features/auditLog');

module.exports = {
  name: Events.InviteCreate,

  async execute(invite) {
    await logInviteEvent('create', invite);
  },
};
