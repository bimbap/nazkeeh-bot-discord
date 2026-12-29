'use strict';

const { Events } = require('discord.js');
const { logThreadEvent } = require('../features/auditLog');

module.exports = {
  name: Events.ThreadDelete,

  async execute(thread) {
    await logThreadEvent('delete', thread);
  },
};
