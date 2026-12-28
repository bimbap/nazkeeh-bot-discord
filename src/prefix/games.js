'use strict';

const {
  getGameLeaderboard,
  getMarriage,
  getReputation,
  getUserGameStats,
  getUserLevel,
  giveReputation,
} = require('../db/repository');
const { computeUserBadges } = require('../features/badges');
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
const { buildColorContainer, EIGHT_BALL_ANSWERS } = require('../commands/fun');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

async function handleGamePrefixCommand({ message, guild, channel, author, command, args, rawArgs, prefix, resolveTargetUser }) {
  if (command === '8ball') {
    if (!rawArgs) {
      await message.reply(`Usage: \`${prefix}8ball <question>\``).catch(() => {});
      return true;
    }
    const answer = EIGHT_BALL_ANSWERS[Math.floor(Math.random() * EIGHT_BALL_ANSWERS.length)];
    await message.reply({ content: `**Q** ${rawArgs.slice(0, 200)}\n**A** ${answer}`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (command === 'flip' || command === 'coinflip') {
    await message.reply({ content: Math.random() < 0.5 ? 'Heads' : 'Tails', allowedMentions: { repliedUser: false } }).catch(() => {});
    return true;
  }

  if (command === 'color') {
    await message.reply({ ...v2Payload({ container: buildColorContainer(args[0]) }), allowedMentions: { repliedUser: false } }).catch(() => {});
    return true;
  }

  if (['game', 'ttt', 'hangman', 'scramble', 'trivia', 'tf', 'wyr'].includes(command)) {
    const sub = command === 'game' ? (args[0] || '').toLowerCase() : command;
    const subArg = command === 'game' ? args[1] : args[0];
    const hk = channel.id || guild.id;

    if (!sub || sub === 'list' || sub === 'help') {
      const container = buildContainer({
        color: COLORS.BRAND,
        header: '## Mini-Games (9 Games + Streaks)',
        sections: [
          `\`${prefix}game trivia [category]\` — 110+ Quiz questions\n` +
          `\`${prefix}game tf\` — 50+ True or False\n` +
          `\`${prefix}game scramble\` — 120+ Word Scramble\n` +
          `\`${prefix}game hangman\` — 120+ Hangman w/ hints\n` +
          `\`${prefix}game guess\` — Number Guess (1–100)\n` +
          `\`${prefix}game wyr\` — 60+ Would You Rather\n` +
          `\`${prefix}game tictactoe [@user]\` — Tic-Tac-Toe\n` +
          `\`${prefix}game connect4 <@user>\` — Connect 4 PvP\n` +
          `\`${prefix}game minesweeper [3-7]\` — Solo 4×4 Minesweeper\n` +
          `\`${prefix}game stats [@user]\` · \`${prefix}game lb [game]\``,
        ],
      });
      await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }

    if (sub === 'connect4' || sub === 'c4') {
      const opp = await resolveTargetUser(message, subArg);
      if (!opp || opp.bot || opp.id === author.id) {
        await message.reply(`Usage: \`${prefix}game connect4 <@user>\` (must be another human member).`).catch(() => {});
        return true;
      }
      await message.reply(buildConnect4Payload(createConnect4(author.id, opp.id))).catch(() => {});
      return true;
    }

    if (sub === 'tictactoe' || sub === 'ttt') {
      const opp = subArg ? await resolveTargetUser(message, subArg) : null;
      if (opp && (opp.bot || opp.id === author.id)) {
        await message.reply(`Pick another human member, or run \`${prefix}game tictactoe\` to play vs Bot.`).catch(() => {});
        return true;
      }
      await message.reply(buildTicTacToePayload(createTicTacToe(author.id, opp ? opp.id : null))).catch(() => {});
      return true;
    }

    if (sub === 'minesweeper' || sub === 'ms') {
      const mines = Math.min(7, Math.max(3, Number.parseInt(subArg, 10) || 4));
      await message.reply(buildMinesweeperPayload(createMinesweeper(author.id, mines))).catch(() => {});
      return true;
    }

    if (sub === 'hangman' || sub === 'hm') {
      await message.reply(buildHangmanPayload(createHangman(author.id, hk))).catch(() => {});
      return true;
    }

    if (sub === 'scramble' || sub === 'scr') {
      await message.reply(buildScramblePayload(createScramble(author.id, hk))).catch(() => {});
      return true;
    }

    if (sub === 'trivia') {
      await message.reply(buildTriviaPayload(createTrivia(author.id, subArg || 'all', hk))).catch(() => {});
      return true;
    }

    if (sub === 'tf' || sub === 'truefalse') {
      await message.reply(buildTrueFalsePayload(createTrueFalse(author.id, hk))).catch(() => {});
      return true;
    }

    if (sub === 'guess') {
      await message.reply(buildNumberGuessPayload(createNumberGuess(author.id))).catch(() => {});
      return true;
    }

    if (sub === 'wyr') {
      await message.reply(buildWyrPayload(createWyr(hk))).catch(() => {});
      return true;
    }

    if (sub === 'stats') {
      const target = subArg ? await resolveTargetUser(message, subArg) : author;
      if (!target) {
        await message.reply(`Usage: \`${prefix}game stats [@user]\``).catch(() => {});
        return true;
      }
      const rows = await getUserGameStats(guild.id, target.id);
      const container = buildContainer({
        color: COLORS.GOLD,
        header: `## ${target.username} — Game Stats`,
        sections: [
          rows.length === 0
            ? 'No games played yet.'
            : rows.map((r) => `**${r.gameType}:** \`${r.wins}W / ${r.losses}L\` · Streak \`${r.currentStreak}\` (Best \`${r.bestStreak}\`)`).join('\n'),
        ],
      });
      await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }

    if (sub === 'lb' || sub === 'leaderboard') {
      const filter = (subArg || 'all').toLowerCase();
      const rows = await getGameLeaderboard(guild.id, filter, 10);
      const container = buildContainer({
        color: COLORS.GOLD,
        header: `## Game Leaderboard · ${filter}`,
        sections: [
          rows.length === 0
            ? 'No wins recorded yet.'
            : rows.map((r, i) => `\`${String(i + 1).padStart(2, '0')}\` <@${r.userId}> — \`${r.wins}W\` · Best Streak \`${r.bestStreak}\``).join('\n'),
        ],
      });
      await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }

    await message.reply(`Unknown game \`${sub}\`. Run \`${prefix}game\` to see available games.`).catch(() => {});
    return true;
  }

  if (command === 'rep') {
    const target = await resolveTargetUser(message, args[0]);
    if (!target || target.bot || target.id === author.id) {
      await message.reply(`Usage: \`${prefix}rep <@user>\` (another human member).`).catch(() => {});
      return true;
    }
    const res = await giveReputation(guild.id, author.id, target.id);
    if (!res.ok) {
      await message.reply({
        content: `Your rep is on cooldown. Try again <t:${Math.ceil(res.retryAtMs / 1000)}:R>.`,
        allowedMentions: { parse: [], repliedUser: false },
      }).catch(() => {});
      return true;
    }
    await message.reply({
      content: `${author} gave **+1 Rep** to ${target} (Total: \`${res.repCount}\`).`,
      allowedMentions: { parse: [], repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'badges') {
    const target = args[0] ? await resolveTargetUser(message, args[0]) : author;
    if (!target) {
      await message.reply(`Usage: \`${prefix}badges [@user]\``).catch(() => {});
      return true;
    }
    const [stats, rep, marriage, member] = await Promise.all([
      getUserLevel(guild.id, target.id),
      getReputation(guild.id, target.id),
      getMarriage(guild.id, target.id),
      guild.members.fetch(target.id).catch(() => null),
    ]);
    const badges = computeUserBadges({
      stats,
      repCount: rep.repCount,
      marriage,
      joinedTimestamp: member?.joinedTimestamp || null,
    });
    const container = buildContainer({
      color: COLORS.GOLD,
      header: `## ${target.username} — Badges (${badges.length})`,
      thumbnailUrl: target.displayAvatarURL({ size: 256 }),
      sections: [badges.map((b) => `\`${b.label}\` — ${b.detail}`).join('\n')],
    });
    await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  return false;
}

module.exports = {
  handleGamePrefixCommand,
};
