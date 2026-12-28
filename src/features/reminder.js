'use strict';

const { getDueReminders, markReminderSent } = require('../db/repository');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const CHECK_INTERVAL_MS = 15_000;
let timer = null;
let polling = false;

function startReminderScheduler(client) {
  if (timer) return;

  timer = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      const due = await getDueReminders();
      for (const r of due) {
        await markReminderSent(r.id);
        const container = buildContainer({
          color: COLORS.GOLD,
          header: '## Reminder',
          sections: [`<@${r.user_id}>\n${r.message}`],
          footer: `Reminder #${r.id}`,
        });
        const channel = await client.channels.fetch(r.channel_id).catch(() => null);
        if (channel && channel.isTextBased()) {
          await channel.send({
            ...v2Payload({ container }),
            allowedMentions: { parse: [], users: [r.user_id] },
          }).catch(() => {});
        } else {
          const user = await client.users.fetch(r.user_id).catch(() => null);
          if (user) {
            await user.send({
              ...v2Payload({ container }),
              allowedMentions: { parse: [], users: [r.user_id] },
            }).catch(() => {});
          }
        }
      }
    } catch (error) {
      console.error('[reminder] Scheduler error:', error.message);
    } finally {
      polling = false;
    }
  }, CHECK_INTERVAL_MS);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}

module.exports = {
  startReminderScheduler,
};
