'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { createPoll } = require('../db/repository');
const { buildPollButtons, buildPollContainer } = require('../features/poll');
const { EPHEMERAL, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('poll')
    .setDescription('Create an interactive button poll (2-4 options).')
    .addStringOption((opt) => opt.setName('question').setDescription('Poll question.').setRequired(true))
    .addStringOption((opt) => opt.setName('option1').setDescription('Option 1.').setRequired(true))
    .addStringOption((opt) => opt.setName('option2').setDescription('Option 2.').setRequired(true))
    .addStringOption((opt) => opt.setName('option3').setDescription('Option 3.'))
    .addStringOption((opt) => opt.setName('option4').setDescription('Option 4.')),

  async execute(interaction) {
    const question = interaction.options.getString('question', true).slice(0, 240);
    const options = [];
    for (let i = 1; i <= 4; i += 1) {
      const val = interaction.options.getString(`option${i}`);
      if (val && val.trim()) options.push(val.trim().slice(0, 72));
    }

    if (options.length < 2) {
      await interaction.reply({ content: 'Provide at least 2 non-empty options.', flags: EPHEMERAL });
      return;
    }

    const container = buildPollContainer({ question, options, votes: {} });
    await interaction.reply({
      ...v2Payload({ container, actionRows: [buildPollButtons(options)] }),
      allowedMentions: { parse: [] },
    });
    const sent = await interaction.fetchReply();
    await createPoll({
      messageId: sent.id,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      question,
      options,
      createdBy: interaction.user.id,
    });
  },
};
