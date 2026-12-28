'use strict';

const { ActivityType, Events } = require('discord.js');
const { config } = require('../config');
const { getPresenceStatuses } = require('../social/persona');
const { startGiveawayScheduler } = require('../features/giveaway');

const PRESENCE_ROTATE_MS = 5 * 60 * 1000;

module.exports = {
  name: Events.ClientReady,
  once: true,

  execute(client) {
    console.log(`[bot] Online as ${client.user.tag} (${client.guilds.cache.size} guild(s))`);

    const statuses = getPresenceStatuses(config.statusText);
    let idx = 0;

    const applyStatus = () => {
      const label = statuses[idx % statuses.length];
      client.user.setActivity(label, { type: ActivityType.Playing });
      idx += 1;
    };

    applyStatus();
    startGiveawayScheduler(client);
    const timer = setInterval(applyStatus, PRESENCE_ROTATE_MS);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  },
};
