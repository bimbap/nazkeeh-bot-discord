'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { getDeletedSnipe, getEditedSnipe } = require('../features/snipe');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('snipe')
    .setDescription('Show the most recently deleted or edited message in this channel.')
    .addStringOption((opt) =>
      opt
        .setName('type')
        .setDescription('Message type')
        .addChoices(
          { name: 'Deleted', value: 'deleted' },
          { name: 'Edited', value: 'edited' }
        )
    ),

  async execute(interaction) {
    const type = interaction.options.getString('type') || 'deleted';

    if (type === 'edited') {
      const entry = getEditedSnipe(interaction.channelId);
      if (!entry) {
        await interaction.reply({ content: 'Nothing recently edited in this channel.', flags: EPHEMERAL });
        return;
      }
      const ts = Math.floor(entry.timestamp / 1000);
      const container = buildContainer({
        color: COLORS.GOLD,
        header: `## Edited Message · ${entry.authorTag}`,
        thumbnailUrl: entry.authorAvatar || undefined,
        sections: [
          `**Before**\n${entry.before}`,
          `**After**\n${entry.after}${entry.jumpUrl ? `\n[Jump](${entry.jumpUrl})` : ''}`,
        ],
        footer: `Edited <t:${ts}:R>`,
      });
      await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
      return;
    }

    const entry = getDeletedSnipe(interaction.channelId);
    if (!entry) {
      await interaction.reply({ content: 'Nothing recently deleted in this channel.', flags: EPHEMERAL });
      return;
    }
    const ts = Math.floor(entry.timestamp / 1000);
    const container = buildContainer({
      color: COLORS.DANGER,
      header: `## Deleted Message · ${entry.authorTag}`,
      thumbnailUrl: entry.authorAvatar || undefined,
      sections: [entry.content || '*Attachment only*'],
      mediaUrl: entry.attachment || undefined,
      footer: `Deleted <t:${ts}:R>`,
    });
    await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
  },
};
