'use strict';

const { Events } = require('discord.js');
const { logMessageBulkDelete } = require('../features/auditLog');

module.exports = {
  name: Events.MessageBulkDelete,

  async execute(messages, channel) {
    await logMessageBulkDelete(messages, channel);
  },
};
