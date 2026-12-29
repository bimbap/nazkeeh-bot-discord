'use strict';

const {
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { recordGameResult } = require('../db/repository');
const { buildRpsRow } = require('../commands/fun');
const {
  answerTrivia,
  answerTrueFalse,
  buildConnect4Payload,
  buildHangmanPayload,
  buildMinesweeperPayload,
  buildNumberGuessPayload,
  buildScramblePayload,
  buildTicTacToePayload,
  buildTriviaPayload,
  buildTrueFalsePayload,
  buildWyrPayload,
  createHangman,
  createMinesweeper,
  createNumberGuess,
  createScramble,
  createTicTacToe,
  createTrivia,
  createTrueFalse,
  createWyr,
  dropConnect4,
  forfeitConnect4,
  getHangman,
  getNumberGuess,
  getScramble,
  giveUpHangman,
  giveUpScramble,
  guessHangmanLetter,
  guessScrambleWord,
  playTicTacToe,
  revealMinesweeper,
  submitNumberGuess,
  voteWyr,
} = require('../features/games');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const RPS_META = {
  rock: { label: 'Rock', emoji: '🪨' },
  paper: { label: 'Paper', emoji: '📄' },
  scissors: { label: 'Scissors', emoji: '✂️' },
};

async function handleRpsButton(interaction) {
  const parts = interaction.customId.slice('rps_play:'.length).split(':');
  const userPick = parts[0];
  const ownerId = parts[1] || '';
  if (!RPS_META[userPick]) return;
  if (ownerId && interaction.user.id !== ownerId) {
    await interaction.reply({ content: 'Start your own round with `/fun rps` or `n!rps`.', flags: EPHEMERAL }).catch(() => {});
    return;
  }

  const choices = Object.keys(RPS_META);
  const botPick = choices[Math.floor(Math.random() * choices.length)];

  let outcome = '## 🤝 Draw!';
  let color = COLORS.SLATE;
  if (
    (userPick === 'rock' && botPick === 'scissors') ||
    (userPick === 'paper' && botPick === 'rock') ||
    (userPick === 'scissors' && botPick === 'paper')
  ) {
    outcome = '## 🏆 You Win!';
    color = COLORS.SUCCESS;
  } else if (userPick !== botPick) {
    outcome = '## 💥 You Lose!';
    color = COLORS.DANGER;
  }

  const container = buildContainer({
    color,
    header: outcome,
    sections: [
      `**You:** ${RPS_META[userPick].emoji} \`${RPS_META[userPick].label}\`  vs  **Bot:** ${RPS_META[botPick].emoji} \`${RPS_META[botPick].label}\``,
    ],
    footer: 'Tap again for a rematch',
  });
  await interaction.update(v2Payload({ container, actionRows: [buildRpsRow(ownerId || interaction.user.id)] }));
}

async function handleGameModal(interaction) {
  const id = interaction.customId;

  if (id.startsWith('hm_modal:')) {
    const gameId = id.slice('hm_modal:'.length);
    const letter = interaction.fields.getTextInputValue('letter');
    const res = guessHangmanLetter(gameId, interaction.user.id, letter);
    if (res.error) {
      await interaction.reply({ content: res.error, flags: EPHEMERAL }).catch(() => {});
    } else {
      const streak = res.game.status !== 'playing'
        ? await recordGameResult(interaction.guildId, interaction.user.id, 'hangman', res.game.status === 'won').catch(() => null)
        : null;
      if (typeof interaction.isFromMessage === 'function' && interaction.isFromMessage()) {
        await interaction.update(buildHangmanPayload(res.game, streak)).catch(() => {});
      } else {
        await interaction.reply(buildHangmanPayload(res.game, streak)).catch(() => {});
      }
    }
    return true;
  }

  if (id.startsWith('scr_modal:')) {
    const gameId = id.slice('scr_modal:'.length);
    const word = interaction.fields.getTextInputValue('word');
    const res = guessScrambleWord(gameId, interaction.user.id, word);
    if (res.error) {
      await interaction.reply({ content: res.error, flags: EPHEMERAL }).catch(() => {});
    } else {
      const streak = res.game.status !== 'playing'
        ? await recordGameResult(interaction.guildId, interaction.user.id, 'scramble', res.game.status === 'won').catch(() => null)
        : null;
      if (typeof interaction.isFromMessage === 'function' && interaction.isFromMessage()) {
        await interaction.update(buildScramblePayload(res.game, streak)).catch(() => {});
      } else {
        await interaction.reply(buildScramblePayload(res.game, streak)).catch(() => {});
      }
    }
    return true;
  }

  if (id.startsWith('ng_modal:')) {
    const gameId = id.slice('ng_modal:'.length);
    const num = interaction.fields.getTextInputValue('number');
    const res = submitNumberGuess(gameId, interaction.user.id, num);
    if (res.error) {
      await interaction.reply({ content: res.error, flags: EPHEMERAL }).catch(() => {});
    } else {
      const streak = res.game.status !== 'playing'
        ? await recordGameResult(interaction.guildId, interaction.user.id, 'guess', res.game.status === 'won').catch(() => null)
        : null;
      if (typeof interaction.isFromMessage === 'function' && interaction.isFromMessage()) {
        await interaction.update(buildNumberGuessPayload(res.game, streak)).catch(() => {});
      } else {
        await interaction.reply(buildNumberGuessPayload(res.game, streak)).catch(() => {});
      }
    }
    return true;
  }

  return false;
}

async function handleGameButton(interaction) {
  const id = interaction.customId;

  if (id.startsWith('rps_play:')) {
    await handleRpsButton(interaction);
    return true;
  }

  if (id.startsWith('c4_col:')) {
    const [, gameId, colStr] = id.split(':');
    const res = dropConnect4(gameId, interaction.user.id, Number.parseInt(colStr, 10));
    if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
    else {
      let streak = null;
      if (res.game.winner === 1 || res.game.winner === 2) {
        const winId = res.game.winner === 1 ? res.game.p1Id : res.game.p2Id;
        const loseId = res.game.winner === 1 ? res.game.p2Id : res.game.p1Id;
        streak = await recordGameResult(interaction.guildId, winId, 'connect4', true).catch(() => null);
        void recordGameResult(interaction.guildId, loseId, 'connect4', false).catch(() => {});
      }
      await interaction.update(buildConnect4Payload(res.game, streak));
    }
    return true;
  }

  if (id.startsWith('c4_forfeit:')) {
    const gameId = id.slice('c4_forfeit:'.length);
    const res = forfeitConnect4(gameId, interaction.user.id);
    if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
    else {
      const winId = res.game.winner === 1 ? res.game.p1Id : res.game.p2Id;
      const loseId = res.game.winner === 1 ? res.game.p2Id : res.game.p1Id;
      const streak = await recordGameResult(interaction.guildId, winId, 'connect4', true).catch(() => null);
      void recordGameResult(interaction.guildId, loseId, 'connect4', false).catch(() => {});
      await interaction.update(buildConnect4Payload(res.game, streak));
    }
    return true;
  }

  if (id.startsWith('ms_cell:')) {
    const [, gameId, idxStr] = id.split(':');
    const res = revealMinesweeper(gameId, interaction.user.id, Number.parseInt(idxStr, 10));
    if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
    else {
      const streak = res.game.status !== 'playing'
        ? await recordGameResult(interaction.guildId, interaction.user.id, 'minesweeper', res.game.status === 'won').catch(() => null)
        : null;
      await interaction.update(buildMinesweeperPayload(res.game, streak));
    }
    return true;
  }

  if (id.startsWith('ttt_cell:')) {
    const [, gameId, idxStr] = id.split(':');
    const res = playTicTacToe(gameId, interaction.user.id, Number.parseInt(idxStr, 10));
    if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
    else {
      let streak = null;
      if (res.game.winner === 1 || res.game.winner === 2) {
        if (res.game.vsBot) {
          streak = await recordGameResult(interaction.guildId, res.game.p1Id, 'tictactoe', res.game.winner === 1).catch(() => null);
        } else {
          const winId = res.game.winner === 1 ? res.game.p1Id : res.game.p2Id;
          const loseId = res.game.winner === 1 ? res.game.p2Id : res.game.p1Id;
          streak = await recordGameResult(interaction.guildId, winId, 'tictactoe', true).catch(() => null);
          void recordGameResult(interaction.guildId, loseId, 'tictactoe', false).catch(() => {});
        }
      }
      await interaction.update(buildTicTacToePayload(res.game, streak));
    }
    return true;
  }

  if (id.startsWith('hm_guess:')) {
    const gameId = id.slice('hm_guess:'.length);
    const game = getHangman(gameId);
    if (!game) {
      await interaction.reply({ content: 'This Hangman game has expired.', flags: EPHEMERAL });
    } else if (game.ownerId !== interaction.user.id) {
      await interaction.reply({ content: 'Start your own game with `/game hangman`.', flags: EPHEMERAL });
    } else {
      const modal = new ModalBuilder()
        .setCustomId(`hm_modal:${gameId}`)
        .setTitle('Hangman — Guess a Letter');
      const input = new TextInputBuilder()
        .setCustomId('letter')
        .setLabel('Single letter (A-Z)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(1);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      await interaction.showModal(modal);
    }
    return true;
  }

  if (id.startsWith('hm_giveup:')) {
    const gameId = id.slice('hm_giveup:'.length);
    const res = giveUpHangman(gameId, interaction.user.id);
    if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
    else {
      const streak = await recordGameResult(interaction.guildId, interaction.user.id, 'hangman', false).catch(() => null);
      await interaction.update(buildHangmanPayload(res.game, streak));
    }
    return true;
  }

  if (id.startsWith('scr_guess:')) {
    const gameId = id.slice('scr_guess:'.length);
    const game = getScramble(gameId);
    if (!game) {
      await interaction.reply({ content: 'This Word Scramble game has expired.', flags: EPHEMERAL });
    } else if (game.ownerId !== interaction.user.id) {
      await interaction.reply({ content: 'Start your own game with `/game scramble`.', flags: EPHEMERAL });
    } else {
      const modal = new ModalBuilder()
        .setCustomId(`scr_modal:${gameId}`)
        .setTitle('Word Scramble — Your Guess');
      const input = new TextInputBuilder()
        .setCustomId('word')
        .setLabel(`Unscramble (${game.word.length} letters)`)
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMinLength(2)
        .setMaxLength(20);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      await interaction.showModal(modal);
    }
    return true;
  }

  if (id.startsWith('scr_giveup:')) {
    const gameId = id.slice('scr_giveup:'.length);
    const res = giveUpScramble(gameId, interaction.user.id);
    if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
    else {
      const streak = await recordGameResult(interaction.guildId, interaction.user.id, 'scramble', false).catch(() => null);
      await interaction.update(buildScramblePayload(res.game, streak));
    }
    return true;
  }

  if (id.startsWith('triv_ans:')) {
    const [, gameId, choiceStr] = id.split(':');
    const res = answerTrivia(gameId, interaction.user.id, Number.parseInt(choiceStr, 10));
    if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
    else {
      const won = res.game.picked === res.game.ans;
      const streak = await recordGameResult(interaction.guildId, interaction.user.id, 'trivia', won).catch(() => null);
      await interaction.update(buildTriviaPayload(res.game, streak));
    }
    return true;
  }

  if (id.startsWith('tf_ans:')) {
    const [, gameId, choiceStr] = id.split(':');
    const res = answerTrueFalse(gameId, interaction.user.id, choiceStr === '1');
    if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
    else {
      const won = res.game.picked === res.game.answer;
      const streak = await recordGameResult(interaction.guildId, interaction.user.id, 'tf', won).catch(() => null);
      await interaction.update(buildTrueFalsePayload(res.game, streak));
    }
    return true;
  }

  if (id.startsWith('game_next:')) {
    const [, type, arg = 'all'] = id.split(':');
    const hk = interaction.channelId || interaction.guildId;
    if (type === 'trivia') await interaction.reply(buildTriviaPayload(createTrivia(interaction.user.id, arg, hk)));
    else if (type === 'tf') await interaction.reply(buildTrueFalsePayload(createTrueFalse(interaction.user.id, hk)));
    else if (type === 'hangman') await interaction.reply(buildHangmanPayload(createHangman(interaction.user.id, hk)));
    else if (type === 'scramble') await interaction.reply(buildScramblePayload(createScramble(interaction.user.id, hk)));
    else if (type === 'guess') await interaction.reply(buildNumberGuessPayload(createNumberGuess(interaction.user.id)));
    else if (type === 'wyr') await interaction.reply(buildWyrPayload(createWyr(hk)));
    else if (type === 'ttt') await interaction.reply(buildTicTacToePayload(createTicTacToe(interaction.user.id, null)));
    else if (type === 'ms') await interaction.reply(buildMinesweeperPayload(createMinesweeper(interaction.user.id, Number.parseInt(arg, 10) || 4)));
    return true;
  }

  if (id.startsWith('ng_guess:')) {
    const gameId = id.slice('ng_guess:'.length);
    const game = getNumberGuess(gameId);
    if (!game) {
      await interaction.reply({ content: 'This Number Guessing game has expired.', flags: EPHEMERAL });
    } else if (game.ownerId !== interaction.user.id) {
      await interaction.reply({ content: 'Start your own game with `/game guess`.', flags: EPHEMERAL });
    } else {
      const modal = new ModalBuilder()
        .setCustomId(`ng_modal:${gameId}`)
        .setTitle(`Guess (${game.min}–${game.max})`);
      const input = new TextInputBuilder()
        .setCustomId('number')
        .setLabel('Enter a number (1-100)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(3);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      await interaction.showModal(modal);
    }
    return true;
  }

  if (id.startsWith('wyr_vote:')) {
    const [, gameId, choiceStr] = id.split(':');
    const res = voteWyr(gameId, interaction.user.id, Number.parseInt(choiceStr, 10));
    if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
    else await interaction.update(buildWyrPayload(res.game));
    return true;
  }

  return false;
}

module.exports = {
  handleGameButton,
  handleGameModal,
};
