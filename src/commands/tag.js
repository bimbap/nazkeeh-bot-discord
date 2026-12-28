'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { getTag, getTags } = require('../db/repository');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('tag')
    .setDescription('Retrieve a server snippet or list available tags.')
    .addStringOption((opt) =>
      opt
        .setName('name')
        .setDescription('Tag name (leave empty to list all)')
        .setAutocomplete(true)
    ),

  async autocomplete(interaction) {
    const focused = String(interaction.options.getFocused() || '').toLowerCase();
    const tags = await getTags(interaction.guildId).catch(() => []);
    const choices = tags
      .filter((t) => t.name.includes(focused))
      .slice(0, 25)
      .map((t) => ({ name: t.name, value: t.name }));
    await interaction.respond(choices).catch(() => {});
  },

  async execute(interaction) {
    const name = interaction.options.getString('name');
    if (!name) {
      await interaction.deferReply({ flags: EPHEMERAL });
      const tags = await getTags(interaction.guildId);
      if (tags.length === 0) {
        await interaction.editReply({ content: 'No tags configured yet.' });
        return;
      }
      const list = tags.map((t) => `\`${t.name}\``).join(' · ');
      const container = buildContainer({
        color: COLORS.BRAND,
        header: `## Tags (${tags.length})`,
        sections: [list],
        footer: 'Use /tag name:<tag>',
      });
      await interaction.editReply(v2Payload({ container, ephemeral: true }));
      return;
    }

    await interaction.deferReply();
    const tag = await getTag(interaction.guildId, name);
    if (!tag) {
      await interaction.editReply({ content: `Tag \`${name}\` not found.` });
      return;
    }
    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## ${tag.name}`,
      sections: [tag.content],
    });
    await interaction.editReply({
      ...v2Payload({ container }),
      allowedMentions: { parse: [] },
    });
  },
};
