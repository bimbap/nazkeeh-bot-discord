'use strict';

const { Events } = require('discord.js');
const { recordEditedMessage } = require('../features/snipe');
const { logMessageEdit } = require('../features/auditLog');

module.exports = {
  name: Events.MessageUpdate,

  async execute(oldMessage, newMessage) {
    if (!newMessage.guild || newMessage.author?.bot) return;
    if (oldMessage.content === newMessage.content) return;
    recordEditedMessage(oldMessage, newMessage);
    await logMessageEdit(oldMessage, newMessage);
  },
};
