'use strict';

const { Events } = require('discord.js');
const { logThreadEvent } = require('../features/auditLog');

module.exports = {
  name: Events.ThreadCreate,

  async execute(thread) {
    await logThreadEvent('create', thread);
  },
};
