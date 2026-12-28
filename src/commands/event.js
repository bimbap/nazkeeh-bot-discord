'use strict';

const {
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');
const { createGiveaway, createPoll, getGiveaway } = require('../db/repository');
const { buildPollButtons, buildPollContainer } = require('../features/poll');
const {
  buildGiveawayContainer,
  buildGiveawayRow,
  concludeGiveaway,
  pickUniqueWinners,
} = require('../features/giveaway');
const { EPHEMERAL, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('event')
    .setDescription('Interactive button polls & restart-safe giveaways.')
    .addSubcommand((sub) =>
      sub
        .setName('poll')
        .setDescription('Create an interactive poll (2-4 options).')
        .addStringOption((opt) => opt.setName('question').setDescription('Poll question.').setRequired(true))
        .addStringOption((opt) => opt.setName('option1').setDescription('Option 1.').setRequired(true))
        .addStringOption((opt) => opt.setName('option2').setDescription('Option 2.').setRequired(true))
        .addStringOption((opt) => opt.setName('option3').setDescription('Option 3.'))
        .addStringOption((opt) => opt.setName('option4').setDescription('Option 4.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('giveaway-start')
        .setDescription('[Admin] Start a button giveaway.')
        .addIntegerOption((opt) => opt.setName('minutes').setDescription('Duration (1-10080 min).').setMinValue(1).setMaxValue(10080).setRequired(true))
        .addStringOption((opt) => opt.setName('prize').setDescription('Prize.').setRequired(true))
        .addIntegerOption((opt) => opt.setName('winners').setDescription('Winner count (1-10).').setMinValue(1).setMaxValue(10))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Target channel.').addChannelTypes(ChannelType.GuildText))
    )
    .addSubcommand((sub) =>
      sub
        .setName('giveaway-end')
        .setDescription('[Admin] End an active giveaway immediately.')
        .addStringOption((opt) => opt.setName('message_id').setDescription('Giveaway message ID.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('giveaway-reroll')
        .setDescription('[Admin] Reroll winner(s) for an ended giveaway.')
        .addStringOption((opt) => opt.setName('message_id').setDescription('Ended giveaway message ID.').setRequired(true))
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'poll') {
      const question = interaction.options.getString('question', true).slice(0, 240);
      const options = [];
      for (let i = 1; i <= 4; i += 1) {
        const val = interaction.options.getString(`option${i}`);
        if (val && val.trim()) options.push(val.trim().slice(0, 72));
      }
      const container = buildPollContainer({ question, options, votes: {} });
      await interaction.reply(v2Payload({ container, actionRows: [buildPollButtons(options)] }));
      const sent = await interaction.fetchReply();
      await createPoll({
        messageId: sent.id,
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        question,
        options,
        createdBy: interaction.user.id,
      });
      return;
    }

    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** permission for giveaways.', flags: EPHEMERAL });
      return;
    }

    if (sub === 'giveaway-start') {
      const minutes = interaction.options.getInteger('minutes', true);
      const prize = interaction.options.getString('prize', true).slice(0, 200);
      const winnerCount = interaction.options.getInteger('winners') || 1;
      const channel = interaction.options.getChannel('channel') || interaction.channel;
      const endsAt = new Date(Date.now() + minutes * 60_000);

      const container = buildGiveawayContainer({
        prize,
        winner_count: winnerCount,
        host_id: interaction.user.id,
        ends_at: endsAt,
        ended: false,
        entries: [],
        winners: [],
      });
      const msg = await channel.send(v2Payload({ container, actionRows: [buildGiveawayRow(false)] }));
      await createGiveaway({
        messageId: msg.id,
        guildId: interaction.guildId,
        channelId: channel.id,
        prize,
        winnerCount,
        hostId: interaction.user.id,
        endsAt,
      });
      await interaction.reply({ content: `Giveaway **${prize}** started in ${channel} (\`${msg.id}\`).`, flags: EPHEMERAL });
      return;
    }

    const messageId = interaction.options.getString('message_id', true).trim();
    const giveaway = await getGiveaway(messageId);
    if (!giveaway || giveaway.guild_id !== interaction.guildId) {
      await interaction.reply({ content: `Giveaway \`${messageId}\` not found in this server.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'giveaway-end') {
      if (giveaway.ended) {
        await interaction.reply({ content: 'This giveaway already ended.', flags: EPHEMERAL });
        return;
      }
      await concludeGiveaway(interaction.client, giveaway);
      await interaction.reply({ content: `Ended giveaway **${giveaway.prize}**.`, flags: EPHEMERAL });
      return;
    }

    if (!giveaway.ended) {
      await interaction.reply({ content: 'End the giveaway first before rerolling.', flags: EPHEMERAL });
      return;
    }
    const winners = pickUniqueWinners(giveaway.entries, giveaway.winner_count);
    if (winners.length === 0) {
      await interaction.reply({ content: 'No participants to reroll.', flags: EPHEMERAL });
      return;
    }
    await interaction.reply({
      content: `🔁 Reroll **${giveaway.prize}**! New winner(s): ${winners.map((id) => `<@${id}>`).join(', ')} 🎉`,
    });
  },
};
