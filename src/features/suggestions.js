'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { COLORS, buildContainer } = require('../ui/v2');

function countVotes(votesObj) {
  const votes = votesObj || {};
  let up = 0;
  let down = 0;
  for (const val of Object.values(votes)) {
    if (val === 'up') up += 1;
    else if (val === 'down') down += 1;
  }
  return { up, down };
}

function buildSuggestionContainer(suggestion, authorLabel) {
  const { up, down } = countVotes(suggestion.votes);
  const statusMap = {
    open: { label: 'Open', color: COLORS.BRAND },
    approved: { label: 'Approved', color: COLORS.SUCCESS },
    denied: { label: 'Denied', color: COLORS.DANGER },
    implemented: { label: 'Implemented', color: COLORS.GOLD },
  };
  const meta = statusMap[suggestion.status] || statusMap.open;
  const noteSection = suggestion.review_note ? `**Staff Note** ${suggestion.review_note}` : null;

  return buildContainer({
    color: meta.color,
    header: `## Suggestion #${suggestion.id} · ${meta.label}`,
    sections: [
      suggestion.content,
      `**By** ${authorLabel || `<@${suggestion.author_id}>`} · ▲ \`${up}\` · ▼ \`${down}\``,
      noteSection,
    ].filter(Boolean),
  });
}

function buildSuggestionButtons(suggestionId, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`suggest_vote:${suggestionId}:up`)
      .setLabel('Upvote')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`suggest_vote:${suggestionId}:down`)
      .setLabel('Downvote')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

module.exports = {
  buildSuggestionContainer,
  buildSuggestionButtons,
};
