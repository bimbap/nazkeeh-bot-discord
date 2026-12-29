'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { finishGiveaway, getDueGiveaways } = require('../db/repository');
const { COLORS, V2_FLAG, buildContainer } = require('../ui/v2');

const CHECK_INTERVAL_MS = 15_000;
let schedulerTimer = null;
let polling = false;

function pickUniqueWinners(entries, count) {
  const pool = [...new Set(Array.isArray(entries) ? entries : [])];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.max(1, Math.floor(Number(count) || 1)));
}

function buildGiveawayContainer(giveaway) {
  const entries = Array.isArray(giveaway.entries) ? giveaway.entries : [];
  const winners = Array.isArray(giveaway.winners) ? giveaway.winners : [];
  const endsTs = Math.floor(new Date(giveaway.ends_at).getTime() / 1000);
  const ended = Boolean(giveaway.ended);

  const sections = [
    [
      `**Host** <@${giveaway.host_id}>`,
      `**Entries** \`${entries.length}\` · **Winners** \`${giveaway.winner_count}\``,
      ended
        ? `**Ended** <t:${endsTs}:f>`
        : `**Ends** <t:${endsTs}:R>`,
    ].join('\n'),
  ];

  if (ended) {
    const winnerText =
      winners.length > 0
        ? winners.map((id) => `<@${id}>`).join(', ')
        : 'None';
    sections.push(`**Winner(s)** ${winnerText}`);
  }

  return buildContainer({
    color: ended ? COLORS.NEUTRAL : COLORS.GOLD,
    header: `## ${giveaway.prize}`,
    sections,
    footer: ended ? 'Giveaway ended' : 'Giveaway active',
  });
}

function buildGiveawayRow(ended = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('giveaway_join')
      .setLabel(ended ? 'Ended' : 'Enter')
      .setStyle(ended ? ButtonStyle.Secondary : ButtonStyle.Success)
      .setDisabled(ended)
  );
}

async function concludeGiveaway(client, giveaway) {
  const winners = pickUniqueWinners(giveaway.entries, giveaway.winner_count);
  const updated = await finishGiveaway(giveaway.message_id, winners);
  if (!updated) return null;

  try {
    const channel = await client.channels.fetch(updated.channel_id);
    if (channel && channel.isTextBased()) {
      const msg = await channel.messages.fetch(updated.message_id).catch(() => null);
      if (msg) {
        await msg.edit({
          components: [buildGiveawayContainer(updated), buildGiveawayRow(true)],
          flags: V2_FLAG,
        });
      }

      if (winners.length > 0) {
        const mentions = winners.map((id) => `<@${id}>`).join(', ');
        await channel.send({
          content: `Selamat ${mentions}! Kamu menang giveaway **${updated.prize}** 🎉`,
          allowedMentions: { parse: [], users: winners },
        });
      } else {
        await channel.send({
          content: `Giveaway **${updated.prize}** selesai, tapi tidak ada peserta yang ikut.`,
          allowedMentions: { parse: [] },
        });
      }
    }
  } catch (error) {
    console.error(`[giveaway:${updated.message_id}] Failed to conclude:`, error.message);
  }

  return updated;
}

function startGiveawayScheduler(client) {
  if (schedulerTimer) return;

  schedulerTimer = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      const due = await getDueGiveaways();
      for (const giveaway of due) {
        await concludeGiveaway(client, giveaway);
      }
    } catch (error) {
      console.error('[giveaway] Scheduler tick failed:', error.message);
    } finally {
      polling = false;
    }
  }, CHECK_INTERVAL_MS);

  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}

module.exports = {
  pickUniqueWinners,
  buildGiveawayContainer,
  buildGiveawayRow,
  concludeGiveaway,
  startGiveawayScheduler,
};
