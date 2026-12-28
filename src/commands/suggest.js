'use strict';

const { PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const {
  createSuggestion,
  getSuggestion,
  reviewSuggestion,
  setSuggestionMessageId,
} = require('../db/repository');
const { buildSuggestionButtons, buildSuggestionContainer } = require('../features/suggestions');
const { getCachedGuildSettings } = require('../social/cache');
const { EPHEMERAL, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('suggest')
    .setDescription('Submit a server suggestion or review one (staff).')
    .addSubcommand((sub) =>
      sub
        .setName('submit')
        .setDescription('Post a new suggestion for voting.')
        .addStringOption((opt) =>
          opt.setName('idea').setDescription('Your suggestion.').setMaxLength(1500).setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('review')
        .setDescription('Update suggestion status (Manage Server).')
        .addIntegerOption((opt) => opt.setName('id').setDescription('Suggestion ID.').setMinValue(1).setRequired(true))
        .addStringOption((opt) =>
          opt
            .setName('status')
            .setDescription('New status.')
            .setRequired(true)
            .addChoices(
              { name: 'Approved', value: 'approved' },
              { name: 'Denied', value: 'denied' },
              { name: 'Implemented', value: 'implemented' }
            )
        )
        .addStringOption((opt) => opt.setName('note').setDescription('Optional staff note.').setMaxLength(500))
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'submit') {
      const settings = await getCachedGuildSettings(interaction.guildId);
      if (!settings?.suggest_channel_id) {
        await interaction.reply({
          content: 'Suggestions are disabled. Ask staff to run `/modules suggest-set`.',
          flags: EPHEMERAL,
        });
        return;
      }
      const channel = interaction.guild.channels.cache.get(settings.suggest_channel_id);
      if (!channel || !channel.isTextBased()) {
        await interaction.reply({ content: 'Configured suggestions channel is missing.', flags: EPHEMERAL });
        return;
      }

      const idea = interaction.options.getString('idea', true).trim();
      if (!idea) {
        await interaction.reply({ content: 'Suggestion cannot be empty.', flags: EPHEMERAL });
        return;
      }
      const botPerms = channel.permissionsFor(interaction.guild.members.me);
      if (!botPerms?.has(PermissionFlagsBits.ViewChannel) || !botPerms?.has(PermissionFlagsBits.SendMessages)) {
        await interaction.reply({ content: `Bot needs **View Channel** and **Send Messages** in ${channel}.`, flags: EPHEMERAL });
        return;
      }
      await interaction.deferReply({ flags: EPHEMERAL });
      const row = await createSuggestion({
        guildId: interaction.guildId,
        channelId: channel.id,
        authorId: interaction.user.id,
        content: idea,
      });
      const sent = await channel.send({
        ...v2Payload({
          container: buildSuggestionContainer(row, interaction.user.tag),
          actionRows: [buildSuggestionButtons(row.id, false)],
        }),
        allowedMentions: { parse: [] },
      });
      await setSuggestionMessageId(row.id, sent.id);
      await interaction.editReply({ content: `Suggestion \`#${row.id}\` posted in ${channel}.` });
      return;
    }

    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** permission to review suggestions.', flags: EPHEMERAL });
      return;
    }
    const id = interaction.options.getInteger('id', true);
    const status = interaction.options.getString('status', true);
    const note = interaction.options.getString('note') || null;
    const existing = await getSuggestion(id);
    if (!existing || existing.guild_id !== interaction.guildId) {
      await interaction.reply({ content: `Suggestion \`#${id}\` not found.`, flags: EPHEMERAL });
      return;
    }
    const updated = await reviewSuggestion(interaction.guildId, id, status, note);
    const channel = interaction.guild.channels.cache.get(updated.channel_id);
    if (channel?.isTextBased() && updated.message_id) {
      const msg = await channel.messages.fetch(updated.message_id).catch(() => null);
      if (msg) {
        await msg.edit({
          ...v2Payload({
            container: buildSuggestionContainer(updated),
            actionRows: [buildSuggestionButtons(updated.id, true)],
          }),
          allowedMentions: { parse: [] },
        }).catch(() => {});
      }
    }
    await interaction.reply({ content: `Suggestion \`#${id}\` marked as **${status}**.`, flags: EPHEMERAL });
  },
};
