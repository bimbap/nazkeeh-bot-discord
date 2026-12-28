'use strict';

const {
  advanceAutoMessage,
  deletePendingAutorole,
  getDueAutoMessages,
  getDuePendingAutoroles,
  getDueTempBans,
  markTempBanUnbanned,
} = require('../db/repository');
const { logModAction } = require('./auditLog');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const CHECK_INTERVAL_MS = 30_000;
let timer = null;
let polling = false;

async function processPendingAutoroles(client) {
  const rows = await getDuePendingAutoroles();
  for (const row of rows) {
    await deletePendingAutorole(row.id);
    const guild = client.guilds.cache.get(row.guild_id);
    if (!guild) continue;
    const role = guild.roles.cache.get(row.role_id);
    const botMember = guild.members.me;
    if (!role || role.managed || role.id === guild.id) continue;
    if (botMember && role.position >= botMember.roles.highest.position) continue;
    const member = await guild.members.fetch(row.user_id).catch(() => null);
    if (!member || member.roles.cache.has(role.id)) continue;
    await member.roles.add(role, 'Delayed join auto-role').catch(() => {});
  }
}

async function processTempBans(client) {
  const rows = await getDueTempBans();
  for (const row of rows) {
    await markTempBanUnbanned(row.id);
    const guild = client.guilds.cache.get(row.guild_id);
    if (!guild) continue;
    await guild.bans.remove(row.user_id, 'Tempban expired').catch(() => {});
    void logModAction(guild, {
      action: 'Tempban Expired',
      moderator: 'Auto-Unban',
      target: `\`${row.user_id}\``,
      reason: row.reason || 'Tempban duration ended.',
      color: COLORS.SUCCESS,
    });
  }
}

async function processAutoMessages(client) {
  const rows = await getDueAutoMessages();
  for (const row of rows) {
    const nextRun = new Date(Date.now() + Math.max(1800, Number(row.interval_sec) || 3600) * 1000);
    await advanceAutoMessage(row.id, nextRun);
    const channel = await client.channels.fetch(row.channel_id).catch(() => null);
    if (!channel || !channel.isTextBased()) continue;

    if (row.title) {
      const container = buildContainer({
        color: COLORS.BRAND,
        header: `## ${row.title}`,
        sections: [row.content],
      });
      await channel
        .send({
          ...v2Payload({ container }),
          allowedMentions: { parse: [] },
        })
        .catch(() => {});
    } else {
      await channel
        .send({
          content: row.content,
          allowedMentions: { parse: [] },
        })
        .catch(() => {});
    }
  }
}

function startCoreScheduler(client) {
  if (timer) return;

  timer = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      await processPendingAutoroles(client);
      await processTempBans(client);
      await processAutoMessages(client);
    } catch (error) {
      console.error('[scheduler] Error:', error.message);
    } finally {
      polling = false;
    }
  }, CHECK_INTERVAL_MS);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}

module.exports = {
  startCoreScheduler,
};
