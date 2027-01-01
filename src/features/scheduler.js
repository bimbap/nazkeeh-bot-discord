'use strict';

const { ChannelType, PermissionFlagsBits } = require('discord.js');
const {
  addVoiceXp,
  advanceAutoMessage,
  deletePendingAutorole,
  expireStaleXpBoosts,
  getAnniversaryGuildsDue,
  getDueAutoMessages,
  getDueBirthdays,
  getDuePendingAutoroles,
  getDueTempBans,
  getGuildsDueWeeklyRecap,
  getHolidayGuilds,
  getQotdGuildsDue,
  getVoiceXpGuildIds,
  getWeeklyTopChatters,
  isXpChannelIgnored,
  markAnniversaryPosted,
  markBirthdayWished,
  markHolidayPosted,
  markQotdPosted,
  markTempBanUnbanned,
  markWeeklyRecapDone,
  resetWeeklyMessages,
} = require('../db/repository');
const { logModAction } = require('./auditLog');
const { buildHolidayCard, getHolidaysForDate } = require('./holidays');
const { getEffectiveXpMultiplier, sendLevelUpAnnouncement, syncMemberLevelRoles } = require('./leveling');
const { getWibDateKey, postQotdForGuild } = require('./qotd');
const { getCachedGuildSettings, invalidateChatterCache } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const CHECK_INTERVAL_MS = 30_000;
const VOICE_XP_INTERVAL_MS = 5 * 60_000;
let timer = null;
let voiceTimer = null;
let polling = false;
let voicePolling = false;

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
        .send({ ...v2Payload({ container }), allowedMentions: { parse: [] } })
        .catch(() => {});
    } else {
      await channel
        .send({ content: row.content, allowedMentions: { parse: [] } })
        .catch(() => {});
    }
  }
}

async function processBirthdays(client) {
  // WIB (UTC+7) calendar date
  const wib = new Date(Date.now() + 7 * 3600_000);
  const year = wib.getUTCFullYear();
  const month = wib.getUTCMonth() + 1;
  const day = wib.getUTCDate();

  const due = await getDueBirthdays(month, day, year);
  for (const row of due) {
    await markBirthdayWished(row.guild_id, row.user_id, year);
    const channel = await client.channels.fetch(row.birthday_channel_id).catch(() => null);
    if (!channel || !channel.isTextBased()) continue;
    const container = buildContainer({
      color: COLORS.GOLD,
      header: '## Happy Birthday',
      sections: [`Happy birthday <@${row.user_id}>. Wishing you a great year ahead.`],
    });
    await channel
      .send({
        ...v2Payload({ container }),
        allowedMentions: { parse: [], users: [row.user_id] },
      })
      .catch(() => {});
  }
}

async function runWeeklyRecapForGuild(client, guildId, settings) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild || !settings?.weekly_channel_id) return false;
  const channel = guild.channels.cache.get(settings.weekly_channel_id);
  if (!channel || !channel.isTextBased()) return false;

  const top = await getWeeklyTopChatters(guildId, 5);
  await markWeeklyRecapDone(guildId);
  await resetWeeklyMessages(guildId);

  if (top.length === 0) return false;

  const winnerId = top[0].user_id;
  let roleNote = '';
  if (settings.weekly_role_id) {
    const role = guild.roles.cache.get(settings.weekly_role_id);
    const botMember = guild.members.me;
    if (role && !role.managed && (!botMember || role.position < botMember.roles.highest.position)) {
      for (const oldMember of role.members.values()) {
        if (oldMember.id !== winnerId) {
          await oldMember.roles.remove(role, 'Weekly recap rotation').catch(() => {});
        }
      }
      const winner = await guild.members.fetch(winnerId).catch(() => null);
      if (winner) {
        await winner.roles.add(role, 'Member of the Week').catch(() => {});
        roleNote = `\n**Member of the Week** ${winner} (${role})`;
      }
    }
  }

  const lines = top.map((row, idx) => {
    const voice = row.voice_minutes > 0 ? ` · \`${row.voice_minutes}m\` VC` : '';
    return `\`${String(idx + 1).padStart(2, '0')}\` <@${row.user_id}> — \`${row.weekly_messages}\` msgs${voice}`;
  });
  const container = buildContainer({
    color: COLORS.GOLD,
    header: '## Weekly Recap',
    sections: [`${lines.join('\n')}${roleNote}`],
    footer: guild.name,
  });
  await channel
    .send({ ...v2Payload({ container }), allowedMentions: { parse: [] } })
    .catch(() => {});
  return true;
}

async function processWeeklyRecaps(client) {
  const due = await getGuildsDueWeeklyRecap();
  for (const row of due) {
    await runWeeklyRecapForGuild(client, row.guild_id, row).catch(() => {});
  }
}

async function processQotd(client) {
  const wib = new Date(Date.now() + 7 * 3600_000);
  if (wib.getUTCHours() < 9) return;
  const todayKey = getWibDateKey();
  const due = await getQotdGuildsDue(todayKey);
  for (const row of due) {
    const posted = await postQotdForGuild(client, row.guild_id, row.qotd_channel_id, todayKey).catch(() => false);
    if (posted) await markQotdPosted(row.guild_id, todayKey).catch(() => {});
  }
}

async function processAnniversaries(client) {
  const wib = new Date(Date.now() + 7 * 3600_000);
  if (wib.getUTCHours() < 9) return;
  const todayKey = getWibDateKey();
  const year = wib.getUTCFullYear();
  const month = wib.getUTCMonth();
  const day = wib.getUTCDate();

  const due = await getAnniversaryGuildsDue(todayKey);
  for (const row of due) {
    await markAnniversaryPosted(row.guild_id, todayKey).catch(() => {});
    const guild = client.guilds.cache.get(row.guild_id);
    if (!guild) continue;
    const channel =
      guild.channels.cache.get(row.anniversary_channel_id) ||
      (await guild.channels.fetch(row.anniversary_channel_id).catch(() => null));
    if (!channel || !channel.isTextBased()) continue;

    const celebrants = [];
    for (const member of guild.members.cache.values()) {
      if (member.user.bot || !member.joinedTimestamp) continue;
      const jWib = new Date(member.joinedTimestamp + 7 * 3600_000);
      const years = year - jWib.getUTCFullYear();
      if (years >= 1 && jWib.getUTCMonth() === month && jWib.getUTCDate() === day) {
        celebrants.push(`<@${member.id}> — **${years} year${years > 1 ? 's' : ''}**`);
      }
    }

    if (celebrants.length === 0) continue;
    const container = buildContainer({
      color: COLORS.GOLD,
      header: '## Server Anniversaries',
      sections: [celebrants.slice(0, 25).join('\n')],
      footer: `${guild.name} · ${todayKey}`,
    });
    await channel
      .send({ ...v2Payload({ container }), allowedMentions: { parse: [] } })
      .catch(() => {});
  }
}

function startVoiceXpScheduler(client) {
  if (voiceTimer) return;
  voiceTimer = setInterval(async () => {
    if (voicePolling) return;
    voicePolling = true;
    try {
      const guildIds = await getVoiceXpGuildIds();
      const wibDay = new Date(Date.now() + 7 * 3600_000).getUTCDay();
      const isWeekend = wibDay === 0 || wibDay === 6;
      for (const guildId of guildIds) {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) continue;
        const settings = await getCachedGuildSettings(guildId).catch(() => null);
        const deltaXp = Math.max(1, Math.round(30 * getEffectiveXpMultiplier(settings, isWeekend)));
        for (const channel of guild.channels.cache.values()) {
          if (!channel.isVoiceBased() || channel.id === guild.afkChannelId) continue;
          const ignored = await isXpChannelIgnored(guildId, channel.id).catch(() => false);
          if (ignored) continue;
          const humans = [...channel.members.values()].filter((m) => !m.user.bot);
          if (humans.length < 2) continue;
          for (const member of humans) {
            if (member.voice?.selfMute || member.voice?.selfDeaf || member.voice?.serverMute || member.voice?.serverDeaf) {
              continue;
            }
            const res = await addVoiceXp(guildId, member.id, deltaXp, 5).catch(() => null);
            if (res?.leveledUp) {
              const { added } = await syncMemberLevelRoles(guild, member, res.level, {
                reason: `Reached level ${res.level} via voice`,
              });
              await sendLevelUpAnnouncement({
                guild,
                user: member.user,
                member,
                level: res.level,
                fallbackChannel: channel.isTextBased() ? channel : null,
                settings,
                unlockedRoles: added,
              });
            }
          }
        }
      }
    } catch (error) {
      console.error('[voicexp] Error:', error.message);
    } finally {
      voicePolling = false;
    }
  }, VOICE_XP_INTERVAL_MS);

  if (typeof voiceTimer.unref === 'function') {
    voiceTimer.unref();
  }
}

async function processExpiredXpBoosts(client) {
  const expired = await expireStaleXpBoosts();
  for (const row of expired) {
    invalidateChatterCache(row.guild_id);
    const guild = client.guilds.cache.get(row.guild_id);
    if (!guild) continue;
    void logModAction(guild, {
      action: 'XP Boost Expired',
      moderator: 'System',
      target: 'Server-wide',
      detail: `Boost ended${row.xp_boost_label ? ` (${row.xp_boost_label})` : ''} · back to 1x`,
      reason: 'Scheduled expiration',
      color: COLORS.WARNING,
    });
  }
}

const HOLIDAY_POST_WINDOW_HOURS = 6;

async function processHolidays(client) {
  const wibNow = new Date(Date.now() + 7 * 3600_000);
  const dateKey = wibNow.toISOString().slice(0, 10);
  const wibHour = wibNow.getUTCHours();
  const dueHolidays = getHolidaysForDate(dateKey).filter(
    (h) => wibHour >= h.postHourWib && wibHour <= h.postHourWib + HOLIDAY_POST_WINDOW_HOURS
  );
  if (dueHolidays.length === 0) return;

  const guilds = await getHolidayGuilds();
  for (const row of guilds) {
    const guild = client.guilds.cache.get(row.guild_id);
    if (!guild) continue;
    const channel = guild.channels.cache.get(row.holiday_channel_id)
      || await guild.channels.fetch(row.holiday_channel_id).catch(() => null);
    if (!channel || !channel.isTextBased()) continue;

    const rawLast = String(row.holiday_last_posted_key || '');
    const postedSet = rawLast.startsWith(`${dateKey}:`)
      ? new Set(rawLast.slice(dateKey.length + 1).split(',').filter(Boolean))
      : new Set();

    const botMember = guild.members.me;
    const canPingEveryone = Boolean(
      row.holiday_ping_everyone &&
      botMember &&
      channel.permissionsFor(botMember)?.has(PermissionFlagsBits.MentionEveryone)
    );

    let updated = false;
    for (const holiday of dueHolidays) {
      if (postedSet.has(holiday.id)) continue;
      const sent = await channel.send(buildHolidayCard(holiday, guild.name, { pingEveryone: canPingEveryone })).catch(() => null);
      if (sent) {
        if (holiday.reactEmoji) {
          await sent.react(holiday.reactEmoji).catch(() => {});
        }
        if (channel.type === ChannelType.GuildAnnouncement && typeof sent.crosspost === 'function') {
          await sent.crosspost().catch(() => {});
        }
        postedSet.add(holiday.id);
        updated = true;
      }
    }
    if (updated) {
      await markHolidayPosted(guild.id, `${dateKey}:${[...postedSet].join(',')}`);
    }
  }
}

async function runSafeJob(label, fn) {
  try {
    await fn();
  } catch (error) {
    console.error(`[scheduler:${label}] Error:`, error.message);
  }
}

function startCoreScheduler(client) {
  startVoiceXpScheduler(client);
  if (timer) return;

  timer = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      await runSafeJob('autoroles', () => processPendingAutoroles(client));
      await runSafeJob('tempbans', () => processTempBans(client));
      await runSafeJob('automessages', () => processAutoMessages(client));
      await runSafeJob('birthdays', () => processBirthdays(client));
      await runSafeJob('weeklyrecap', () => processWeeklyRecaps(client));
      await runSafeJob('qotd', () => processQotd(client));
      await runSafeJob('anniversaries', () => processAnniversaries(client));
      await runSafeJob('holidays', () => processHolidays(client));
      await runSafeJob('xpboosts', () => processExpiredXpBoosts(client));
    } finally {
      polling = false;
    }
  }, CHECK_INTERVAL_MS);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}

module.exports = {
  HOLIDAY_POST_WINDOW_HOURS,
  runWeeklyRecapForGuild,
  startCoreScheduler,
};
