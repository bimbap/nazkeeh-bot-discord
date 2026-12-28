'use strict';

const { getCountingState, saveCountingState } = require('../db/repository');

async function handleCountingMessage(message, settings) {
  if (!settings?.counting_channel_id) return false;
  if (message.channel.id !== settings.counting_channel_id) return false;

  const trimmed = String(message.content || '').trim();
  if (!/^\d+$/.test(trimmed)) return false;

  const num = Number.parseInt(trimmed, 10);
  const state = await getCountingState(message.guild.id);
  const expected = (Number(state.current_count) || 0) + 1;

  if (state.last_user_id === message.author.id) {
    await message.react('❌').catch(() => {});
    await saveCountingState(message.guild.id, 0, null, Number(state.high_score) || 0);
    await message.reply({
      content: `Ruined by ${message.author} (no double turns). Restart at \`1\`.`,
      allowedMentions: { parse: [] },
    }).catch(() => {});
    return true;
  }

  if (num !== expected) {
    await message.react('❌').catch(() => {});
    await saveCountingState(message.guild.id, 0, null, Number(state.high_score) || 0);
    await message.reply({
      content: `Wrong number (expected \`${expected}\`). Restart at \`1\`.`,
      allowedMentions: { parse: [] },
    }).catch(() => {});
    return true;
  }

  const nextHigh = Math.max(Number(state.high_score) || 0, num);
  await saveCountingState(message.guild.id, num, message.author.id, nextHigh);
  await message.react(num % 100 === 0 ? '🎉' : '✅').catch(() => {});
  return true;
}

module.exports = {
  handleCountingMessage,
};
