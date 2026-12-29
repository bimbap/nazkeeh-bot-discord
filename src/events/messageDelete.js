'use strict';

const { Events } = require('discord.js');
const { recordDeletedMessage } = require('../features/snipe');
const { logMessageDelete } = require('../features/auditLog');

module.exports = {
  name: Events.MessageDelete,

  async execute(message) {
    if (!message.guild || message.author?.bot) return;
    recordDeletedMessage(message);
    await logMessageDelete(message);
  },
};
