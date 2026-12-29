'use strict';

const { Events } = require('discord.js');
const { logChannelEvent } = require('../features/auditLog');

module.exports = {
  name: Events.ChannelDelete,

  async execute(channel) {
    await logChannelEvent('delete', channel);
  },
};
