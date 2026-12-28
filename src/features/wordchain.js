'use strict';

const { getWordchainState, saveWordchainState } = require('../db/repository');

const WORD_REGEX = /^[a-z]{2,32}$/i;

function validateWordchainMove(rawContent, state, userId) {
  const trimmed = String(rawContent || '').trim();
  if (!WORD_REGEX.test(trimmed)) {
    return { ignored: true };
  }

  const word = trimmed.toLowerCase();
  const usedWords = Array.isArray(state?.usedWords) ? state.usedWords : [];
  const lastWord = state?.lastWord ? String(state.lastWord).toLowerCase() : null;
  const streak = Math.max(0, Number(state?.streak) || 0);
  const bestStreak = Math.max(0, Number(state?.bestStreak) || 0);

  if (lastWord) {
    if (state.lastUserId === userId) {
      return {
        ignored: false,
        ok: false,
        reason: 'no_double_turn',
        message: 'No double turns — let someone else go next. Streak reset.',
        nextState: { lastWord: null, lastUserId: null, streak: 0, bestStreak, usedWords: [] },
      };
    }

    const expectedLetter = lastWord.slice(-1);
    if (word[0] !== expectedLetter) {
      return {
        ignored: false,
        ok: false,
        reason: 'wrong_letter',
        expectedLetter,
        message: `Word must start with \`${expectedLetter.toUpperCase()}\` (after **${lastWord}**). Streak reset.`,
        nextState: { lastWord: null, lastUserId: null, streak: 0, bestStreak, usedWords: [] },
      };
    }

    if (usedWords.includes(word)) {
      return {
        ignored: false,
        ok: false,
        reason: 'duplicate',
        message: `**${word}** was already used in this streak. Streak reset.`,
        nextState: { lastWord: null, lastUserId: null, streak: 0, bestStreak, usedWords: [] },
      };
    }
  }

  const nextStreak = streak + 1;
  const nextBest = Math.max(bestStreak, nextStreak);
  const nextUsed = [...usedWords, word].slice(-300);

  return {
    ignored: false,
    ok: true,
    word,
    streak: nextStreak,
    bestStreak: nextBest,
    nextState: {
      lastWord: word,
      lastUserId: userId,
      streak: nextStreak,
      bestStreak: nextBest,
      usedWords: nextUsed,
    },
  };
}

async function handleWordchainMessage(message, settings) {
  if (!settings?.wordchain_channel_id) return false;
  if (message.channel.id !== settings.wordchain_channel_id) return false;

  const trimmed = String(message.content || '').trim();
  if (!WORD_REGEX.test(trimmed)) return false;

  const state = await getWordchainState(message.guild.id);
  const res = validateWordchainMove(trimmed, state, message.author.id);
  if (res.ignored) return false;

  await saveWordchainState(message.guild.id, res.nextState);
  if (!res.ok) {
    await message.react('❌').catch(() => {});
    await message
      .reply({
        content: res.message,
        allowedMentions: { parse: [], repliedUser: false },
      })
      .catch(() => {});
    return true;
  }

  await message.react(res.streak % 10 === 0 ? '🔥' : '✅').catch(() => {});
  return true;
}

module.exports = {
  handleWordchainMessage,
  validateWordchainMove,
};
