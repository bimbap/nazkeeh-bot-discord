'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { buildProgressBar } = require('../utils/format');
const { COLORS, buildContainer } = require('../ui/v2');

function buildPollContainer(poll) {
  const options = Array.isArray(poll.options) ? poll.options : [];
  const votes = poll.votes && typeof poll.votes === 'object' ? poll.votes : {};
  const counts = options.map(() => 0);

  for (const choice of Object.values(votes)) {
    const idx = Number(choice);
    if (Number.isInteger(idx) && idx >= 0 && idx < counts.length) {
      counts[idx] += 1;
    }
  }

  const totalVotes = counts.reduce((sum, n) => sum + n, 0);
  const lines = options.map((label, idx) => {
    const count = counts[idx];
    const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
    const bar = buildProgressBar(count, Math.max(totalVotes, 1), 12);
    return `**${idx + 1}. ${label}**\n\`${bar}\` **${pct}%** (${count} vote)`;
  });

  return buildContainer({
    color: COLORS.BRAND,
    header: `## 📊 ${poll.question}`,
    sections: [lines.join('\n\n')],
    footer: `Total voters: ${totalVotes} • Klik tombol di bawah untuk vote`,
  });
}

function buildPollButtons(options) {
  const buttons = options.slice(0, 5).map((label, idx) =>
    new ButtonBuilder()
      .setCustomId(`poll_vote:${idx}`)
      .setLabel(`${idx + 1}. ${String(label).slice(0, 72)}`)
      .setStyle(ButtonStyle.Primary)
  );
  return new ActionRowBuilder().addComponents(buttons);
}

module.exports = {
  buildPollContainer,
  buildPollButtons,
};
