'use strict';

const { Events } = require('discord.js');
const { config } = require('../config');
const { getPresenceStatuses } = require('../social/persona');
const { startGiveawayScheduler } = require('../features/giveaway');
const { startReminderScheduler } = require('../features/reminder');
const { startCoreScheduler } = require('../features/scheduler');
const { startMessageCachePruner } = require('../features/messageCache');

const PRESENCE_ROTATE_MS = 5 * 60 * 1000;

module.exports = {
  name: Events.ClientReady,
  once: true,

  execute(client) {
    console.log(`[bot] Online as ${client.user.tag} (${client.guilds.cache.size} guild(s))`);

    const statuses = getPresenceStatuses(config.statusText);
    let idx = 0;

    const applyStatus = () => {
      const entry = statuses[idx % statuses.length];
      const memberCount = client.guilds.cache.reduce((sum, g) => sum + (g.memberCount || 0), 0);
      const guildCount = client.guilds.cache.size;
      const text = entry.text
        .replaceAll('{members}', memberCount.toLocaleString())
        .replaceAll('{guilds}', String(guildCount));
      client.user.setActivity(text, { type: entry.type });
      idx += 1;
    };

    applyStatus();
    client.application?.commands?.fetch().catch(() => {});
    startGiveawayScheduler(client);
    startReminderScheduler(client);
    startCoreScheduler(client);
    startMessageCachePruner();
    const timer = setInterval(applyStatus, PRESENCE_ROTATE_MS);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  },
};
