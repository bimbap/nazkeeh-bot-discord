'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { getGameLeaderboard, getUserGameStats } = require('../db/repository');
const { TRIVIA_CATEGORIES } = require('../features/gameBanks');
const {
  buildConnect4Payload,
  buildHangmanPayload,
  buildMinesweeperPayload,
  buildNumberGuessPayload,
  buildScramblePayload,
  buildTicTacToePayload,
  buildTriviaPayload,
  buildTrueFalsePayload,
  buildWyrPayload,
  createConnect4,
  createHangman,
  createMinesweeper,
  createNumberGuess,
  createScramble,
  createTicTacToe,
  createTrivia,
  createTrueFalse,
  createWyr,
} = require('../features/games');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const GAME_LABELS = {
  trivia: 'Trivia',
  tf: 'True/False',
  hangman: 'Hangman',
  scramble: 'Word Scramble',
  guess: 'Number Guess',
  minesweeper: 'Minesweeper',
  tictactoe: 'Tic-Tac-Toe',
  connect4: 'Connect 4',
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName('game')
    .setDescription('Play 9 interactive mini-games with win streaks & leaderboards.')
    .addSubcommand((sub) =>
      sub
        .setName('trivia')
        .setDescription('Answer a multiple-choice trivia question (110+ bank).')
        .addStringOption((opt) =>
          opt
            .setName('category')
            .setDescription('Optional trivia category.')
            .addChoices(
              { name: 'All Categories', value: 'all' },
              ...TRIVIA_CATEGORIES.map((c) => ({ name: c, value: c.toLowerCase() }))
            )
        )
    )
    .addSubcommand((sub) =>
      sub.setName('tf').setDescription('Rapid-fire True or False facts & myths (50+ bank).')
    )
    .addSubcommand((sub) =>
      sub.setName('scramble').setDescription('Unscramble a word from 120+ words with hints.')
    )
    .addSubcommand((sub) =>
      sub.setName('hangman').setDescription('Play solo Hangman with category hints (120+ words).')
    )
    .addSubcommand((sub) =>
      sub.setName('guess').setDescription('Guess the secret number from 1 to 100.')
    )
    .addSubcommand((sub) =>
      sub.setName('wyr').setDescription('Post an interactive Would You Rather dilemma (60+ bank).')
    )
    .addSubcommand((sub) =>
      sub
        .setName('tictactoe')
        .setDescription('Play Tic-Tac-Toe (vs another member or Bot).')
        .addUserOption((opt) => opt.setName('opponent').setDescription('Optional opponent (omit to play vs Bot).'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('minesweeper')
        .setDescription('Play solo Minesweeper (4x4 button grid).')
        .addIntegerOption((opt) => opt.setName('mines').setDescription('Number of mines (3-7, default 4).').setMinValue(3).setMaxValue(7))
    )
    .addSubcommand((sub) =>
      sub
        .setName('connect4')
        .setDescription('Challenge another member to Connect 4.')
        .addUserOption((opt) => opt.setName('opponent').setDescription('Member to play against.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('stats')
        .setDescription('View mini-game wins, losses, and win streaks.')
        .addUserOption((opt) => opt.setName('user').setDescription('Member to inspect (default: you).'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('leaderboard')
        .setDescription('View top mini-game players & best streaks.')
        .addStringOption((opt) =>
          opt
            .setName('game')
            .setDescription('Filter by game (default: Overall).')
            .addChoices(
              { name: 'Overall', value: 'all' },
              ...Object.entries(GAME_LABELS).map(([value, name]) => ({ name, value }))
            )
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const historyKey = interaction.channelId || interaction.guildId;

    if (sub === 'connect4') {
      const opponent = interaction.options.getUser('opponent', true);
      if (opponent.bot || opponent.id === interaction.user.id) {
        await interaction.reply({ content: 'Pick another human member as your opponent.', flags: EPHEMERAL });
        return;
      }
      await interaction.reply(buildConnect4Payload(createConnect4(interaction.user.id, opponent.id)));
      return;
    }

    if (sub === 'tictactoe') {
      const opponent = interaction.options.getUser('opponent');
      if (opponent && (opponent.bot || opponent.id === interaction.user.id)) {
        await interaction.reply({ content: 'Pick another human member, or omit opponent to play vs Bot.', flags: EPHEMERAL });
        return;
      }
      await interaction.reply(buildTicTacToePayload(createTicTacToe(interaction.user.id, opponent ? opponent.id : null)));
      return;
    }

    if (sub === 'hangman') {
      await interaction.reply(buildHangmanPayload(createHangman(interaction.user.id, historyKey)));
      return;
    }

    if (sub === 'scramble') {
      await interaction.reply(buildScramblePayload(createScramble(interaction.user.id, historyKey)));
      return;
    }

    if (sub === 'trivia') {
      const category = interaction.options.getString('category') || 'all';
      await interaction.reply(buildTriviaPayload(createTrivia(interaction.user.id, category, historyKey)));
      return;
    }

    if (sub === 'tf') {
      await interaction.reply(buildTrueFalsePayload(createTrueFalse(interaction.user.id, historyKey)));
      return;
    }

    if (sub === 'guess') {
      await interaction.reply(buildNumberGuessPayload(createNumberGuess(interaction.user.id)));
      return;
    }

    if (sub === 'wyr') {
      await interaction.reply(buildWyrPayload(createWyr(historyKey)));
      return;
    }

    if (sub === 'stats') {
      const target = interaction.options.getUser('user') || interaction.user;
      await interaction.deferReply();
      const rows = await getUserGameStats(interaction.guildId, target.id);
      if (rows.length === 0) {
        const container = buildContainer({
          color: COLORS.NEUTRAL,
          header: `## ${target.username} — Game Stats`,
          sections: ['No games played yet. Try `/game trivia`, `/game tf`, or `/game scramble`.'],
        });
        await interaction.editReply(v2Payload({ container }));
        return;
      }
      const totalWins = rows.reduce((s, r) => s + r.wins, 0);
      const totalLosses = rows.reduce((s, r) => s + r.losses, 0);
      const totalGames = totalWins + totalLosses;
      const winRate = totalGames > 0 ? Math.round((totalWins / totalGames) * 100) : 0;
      const bestEver = Math.max(...rows.map((r) => r.bestStreak));
      const lines = rows.map((r) => {
        const fire = r.currentStreak >= 2 ? ' 🔥' : '';
        return `**${GAME_LABELS[r.gameType] || r.gameType}:** \`${r.wins}W / ${r.losses}L\` · Streak \`${r.currentStreak}\`${fire} (Best \`${r.bestStreak}\`)`;
      });
      const container = buildContainer({
        color: COLORS.GOLD,
        header: `## 🎮 ${target.username} — Game Stats`,
        thumbnailUrl: target.displayAvatarURL({ size: 256 }),
        sections: [
          `**Total:** \`${totalWins}W / ${totalLosses}L\` (\`${winRate}% WR\`) · **Best Streak:** \`${bestEver}\``,
          lines.join('\n'),
        ],
        footer: `${interaction.guild.name} · Keep winning to climb the leaderboard`,
      });
      await interaction.editReply(v2Payload({ container }));
      return;
    }

    if (sub === 'leaderboard') {
      const filter = interaction.options.getString('game') || 'all';
      await interaction.deferReply();
      const rows = await getGameLeaderboard(interaction.guildId, filter, 10);
      const label = filter === 'all' ? 'Overall' : GAME_LABELS[filter] || filter;
      if (rows.length === 0) {
        const container = buildContainer({
          color: COLORS.NEUTRAL,
          header: `## Game Leaderboard · ${label}`,
          sections: ['No wins recorded yet. Play any `/game` to claim `#1`.'],
        });
        await interaction.editReply(v2Payload({ container }));
        return;
      }
      const medals = ['🥇', '🥈', '🥉'];
      const lines = rows.map((r, i) => {
        const rank = medals[i] || `\`${String(i + 1).padStart(2, '0')}\``;
        return `${rank} <@${r.userId}> — \`${r.wins}W\` · Best Streak \`${r.bestStreak}\``;
      });
      const container = buildContainer({
        color: COLORS.GOLD,
        header: `## 🏆 Game Leaderboard · ${label}`,
        sections: [lines.join('\n')],
        footer: `${interaction.guild.name} · Top ${rows.length} players`,
      });
      await interaction.editReply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
      return;
    }

    const mines = interaction.options.getInteger('mines') ?? 4;
    await interaction.reply(buildMinesweeperPayload(createMinesweeper(interaction.user.id, mines)));
  },
};
