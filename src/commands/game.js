'use strict';

const { SlashCommandBuilder } = require('discord.js');
const {
  buildConnect4Payload,
  buildMinesweeperPayload,
  createConnect4,
  createMinesweeper,
} = require('../features/games');
const { EPHEMERAL } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('game')
    .setDescription('Play interactive mini-games in chat.')
    .addSubcommand((sub) =>
      sub
        .setName('connect4')
        .setDescription('Challenge another member to Connect 4.')
        .addUserOption((opt) => opt.setName('opponent').setDescription('Member to play against.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('minesweeper')
        .setDescription('Play solo Minesweeper (4x4 button grid).')
        .addIntegerOption((opt) => opt.setName('mines').setDescription('Number of mines (3-7, default 4).').setMinValue(3).setMaxValue(7))
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'connect4') {
      const opponent = interaction.options.getUser('opponent', true);
      if (opponent.bot || opponent.id === interaction.user.id) {
        await interaction.reply({ content: 'Pick another human member as your opponent.', flags: EPHEMERAL });
        return;
      }
      const game = createConnect4(interaction.user.id, opponent.id);
      await interaction.reply(buildConnect4Payload(game));
      return;
    }

    const mines = interaction.options.getInteger('mines') ?? 4;
    const game = createMinesweeper(interaction.user.id, mines);
    await interaction.reply(buildMinesweeperPayload(game));
  },
};
