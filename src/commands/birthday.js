'use strict';

const { SlashCommandBuilder } = require('discord.js');
const {
  getBirthday,
  getUpcomingBirthdays,
  removeBirthday,
  setBirthday,
} = require('../db/repository');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('birthday')
    .setDescription('Set or view member birthdays.')
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Save your birthday.')
        .addIntegerOption((opt) => opt.setName('month').setDescription('Month (1-12).').setMinValue(1).setMaxValue(12).setRequired(true))
        .addIntegerOption((opt) => opt.setName('day').setDescription('Day (1-31).').setMinValue(1).setMaxValue(31).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('view')
        .setDescription('View a member birthday.')
        .addUserOption((opt) => opt.setName('user').setDescription('Member (defaults to you).'))
    )
    .addSubcommand((sub) => sub.setName('remove').setDescription('Remove your saved birthday.'))
    .addSubcommand((sub) => sub.setName('upcoming').setDescription('List saved birthdays in this server.')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const { guildId, user } = interaction;

    if (sub === 'set') {
      const month = interaction.options.getInteger('month', true);
      const day = interaction.options.getInteger('day', true);
      if (day > DAYS_IN_MONTH[month - 1]) {
        await interaction.reply({ content: `Invalid date: ${MONTHS[month - 1]} ${day}.`, flags: EPHEMERAL });
        return;
      }
      await setBirthday(guildId, user.id, month, day);
      await interaction.reply({
        content: `Birthday saved as **${MONTHS[month - 1]} ${day}**.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'remove') {
      const removed = await removeBirthday(guildId, user.id);
      await interaction.reply({
        content: removed ? 'Birthday removed.' : 'No birthday saved.',
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'view') {
      const target = interaction.options.getUser('user') || user;
      const row = await getBirthday(guildId, target.id);
      await interaction.reply({
        content: row
          ? `**${target.username}** — ${MONTHS[row.birth_month - 1]} ${row.birth_day}`
          : `No birthday saved for **${target.username}**.`,
        flags: EPHEMERAL,
      });
      return;
    }

    await interaction.deferReply({ flags: EPHEMERAL });
    const rows = await getUpcomingBirthdays(guildId, 15);
    if (rows.length === 0) {
      await interaction.editReply({ content: 'No birthdays saved yet.' });
      return;
    }
    const container = buildContainer({
      color: COLORS.GOLD,
      header: `## Birthdays (${rows.length})`,
      sections: [rows.map((r) => `<@${r.user_id}> — **${MONTHS[r.birth_month - 1]} ${r.birth_day}**`).join('\n')],
    });
    await interaction.editReply({
      ...v2Payload({ container, ephemeral: true }),
      allowedMentions: { parse: [] },
    });
  },
};
