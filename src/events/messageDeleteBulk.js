'use strict';

const { Events } = require('discord.js');
const { logMessageBulkDelete } = require('../features/auditLog');
const { hydrateMessagesBulk } = require('../features/messageCache');

module.exports = {
  name: Events.MessageBulkDelete,

  async execute(messages, channel) {
    const hydratedMap = await hydrateMessagesBulk(messages);
    await logMessageBulkDelete(messages, channel, hydratedMap);
  },
};
