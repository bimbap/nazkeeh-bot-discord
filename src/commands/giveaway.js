'use strict';

const {
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');
const { createGiveaway, getGiveaway } = require('../db/repository');
const {
  buildGiveawayContainer,
  buildGiveawayRow,
  concludeGiveaway,
  pickUniqueWinners,
} = require('../features/giveaway');
const { EPHEMERAL, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Start, end, or reroll restart-safe button giveaways.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('start')
        .setDescription('Start a button giveaway.')
        .addIntegerOption((opt) => opt.setName('minutes').setDescription('Duration (1-10080 min).').setMinValue(1).setMaxValue(10080).setRequired(true))
        .addStringOption((opt) => opt.setName('prize').setDescription('Prize.').setRequired(true))
        .addIntegerOption((opt) => opt.setName('winners').setDescription('Winner count (1-10).').setMinValue(1).setMaxValue(10))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Target channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('end')
        .setDescription('End an active giveaway immediately.')
        .addStringOption((opt) => opt.setName('message_id').setDescription('Giveaway message ID.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('reroll')
        .setDescription('Reroll winner(s) for an ended giveaway.')
        .addStringOption((opt) => opt.setName('message_id').setDescription('Ended giveaway message ID.').setRequired(true))
    ),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** permission to manage giveaways.', flags: EPHEMERAL });
      return;
    }

    const sub = interaction.options.getSubcommand();

    if (sub === 'start') {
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
      const msg = await channel.send({
        ...v2Payload({ container, actionRows: [buildGiveawayRow(false)] }),
        allowedMentions: { parse: [] },
      });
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

    if (sub === 'end') {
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
      allowedMentions: { parse: [], users: winners },
    });
  },
};
