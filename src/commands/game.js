'use strict';

const { SlashCommandBuilder } = require('discord.js');
const {
  buildConnect4Payload,
  buildHangmanPayload,
  buildMinesweeperPayload,
  buildNumberGuessPayload,
  buildTicTacToePayload,
  buildTriviaPayload,
  buildWyrPayload,
  createConnect4,
  createHangman,
  createMinesweeper,
  createNumberGuess,
  createTicTacToe,
  createTrivia,
  createWyr,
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
    )
    .addSubcommand((sub) =>
      sub
        .setName('tictactoe')
        .setDescription('Play Tic-Tac-Toe (vs another member or Bot).')
        .addUserOption((opt) => opt.setName('opponent').setDescription('Optional opponent (omit to play vs Bot).'))
    )
    .addSubcommand((sub) =>
      sub.setName('hangman').setDescription('Play solo Hangman with letter guessing.')
    )
    .addSubcommand((sub) =>
      sub.setName('trivia').setDescription('Answer a multiple-choice trivia question.')
    )
    .addSubcommand((sub) =>
      sub.setName('guess').setDescription('Guess the secret number from 1 to 100.')
    )
    .addSubcommand((sub) =>
      sub.setName('wyr').setDescription('Post an interactive Would You Rather poll.')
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

    if (sub === 'tictactoe') {
      const opponent = interaction.options.getUser('opponent');
      if (opponent && (opponent.bot || opponent.id === interaction.user.id)) {
        await interaction.reply({ content: 'Pick another human member, or omit opponent to play vs Bot.', flags: EPHEMERAL });
        return;
      }
      const game = createTicTacToe(interaction.user.id, opponent ? opponent.id : null);
      await interaction.reply(buildTicTacToePayload(game));
      return;
    }

    if (sub === 'hangman') {
      await interaction.reply(buildHangmanPayload(createHangman(interaction.user.id)));
      return;
    }

    if (sub === 'trivia') {
      await interaction.reply(buildTriviaPayload(createTrivia(interaction.user.id)));
      return;
    }

    if (sub === 'guess') {
      await interaction.reply(buildNumberGuessPayload(createNumberGuess(interaction.user.id)));
      return;
    }

    if (sub === 'wyr') {
      await interaction.reply(buildWyrPayload(createWyr()));
      return;
    }

    const mines = interaction.options.getInteger('mines') ?? 4;
    const game = createMinesweeper(interaction.user.id, mines);
    await interaction.reply(buildMinesweeperPayload(game));
  },
};
