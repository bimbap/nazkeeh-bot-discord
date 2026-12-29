'use strict';

const { Events } = require('discord.js');
const { logChannelEvent } = require('../features/auditLog');

module.exports = {
  name: Events.ChannelUpdate,

  async execute(oldChannel, newChannel) {
    await logChannelEvent('update', newChannel, oldChannel);
  },
};
