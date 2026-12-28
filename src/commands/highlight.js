'use strict';

const { SlashCommandBuilder } = require('discord.js');
const {
  addHighlight,
  clearUserHighlights,
  getUserHighlights,
  removeHighlight,
} = require('../db/repository');
const { invalidateHighlightCache } = require('../features/highlights');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('highlight')
    .setDescription('Get DM alerts when keywords are mentioned in channels you can view.')
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Subscribe to a keyword (max 10 per server).')
        .addStringOption((opt) =>
          opt.setName('keyword').setDescription('Keyword (2-40 chars).').setMinLength(2).setMaxLength(40).setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('List your subscribed keywords.'))
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Unsubscribe from a keyword.')
        .addStringOption((opt) => opt.setName('keyword').setDescription('Keyword to remove.').setRequired(true))
    )
    .addSubcommand((sub) => sub.setName('clear').setDescription('Remove all your highlights in this server.')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const { guildId, user } = interaction;

    if (sub === 'add') {
      const keyword = interaction.options.getString('keyword', true);
      try {
        const res = await addHighlight(guildId, user.id, keyword);
        invalidateHighlightCache(guildId);
        await interaction.reply({
          content: res.duplicate
            ? `\`${res.keyword}\` is already in your highlights.`
            : `Added highlight \`${res.keyword}\`. You will receive DMs when inactive in a channel.`,
          flags: EPHEMERAL,
        });
      } catch (error) {
        await interaction.reply({ content: error.message, flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'remove') {
      const keyword = interaction.options.getString('keyword', true);
      const removed = await removeHighlight(guildId, user.id, keyword);
      invalidateHighlightCache(guildId);
      await interaction.reply({
        content: removed ? `Removed highlight \`${keyword.trim().toLowerCase()}\`.` : 'Keyword not found in your highlights.',
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'clear') {
      const count = await clearUserHighlights(guildId, user.id);
      invalidateHighlightCache(guildId);
      await interaction.reply({
        content: count > 0 ? `Cleared \`${count}\` highlight(s).` : 'You have no highlights to clear.',
        flags: EPHEMERAL,
      });
      return;
    }

    await interaction.deferReply({ flags: EPHEMERAL });
    const rows = await getUserHighlights(guildId, user.id);
    if (rows.length === 0) {
      await interaction.editReply({ content: 'No highlights configured. Add one with `/highlight add`.' });
      return;
    }
    const container = buildContainer({
      color: COLORS.GOLD,
      header: `## Highlights (${rows.length}/10)`,
      sections: [rows.map((r) => `\`${r.keyword}\``).join(' · ')],
      footer: '5m cooldown per keyword · Private channels excluded',
    });
    await interaction.editReply(v2Payload({ container, ephemeral: true }));
  },
};
