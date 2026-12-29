'use strict';

const { Events } = require('discord.js');
const { logChannelEvent } = require('../features/auditLog');

module.exports = {
  name: Events.ChannelCreate,

  async execute(channel) {
    await logChannelEvent('create', channel);
  },
};
