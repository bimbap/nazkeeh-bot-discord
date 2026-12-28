'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
} = require('discord.js');

function buildMusicControlRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('music_pause')
      .setLabel('Pause / Resume')
      .setEmoji('⏯️')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_skip')
      .setLabel('Skip')
      .setEmoji('⏭️')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('music_shuffle')
      .setLabel('Shuffle')
      .setEmoji('🔀')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_stop')
      .setLabel('Stop')
      .setEmoji('⏹️')
      .setStyle(ButtonStyle.Danger)
  );
}

function buildMusicQuickSelect() {
  const select = new StringSelectMenuBuilder()
    .setCustomId('music_quick')
    .setPlaceholder('Quick Volume & Loop Settings...')
    .addOptions([
      { label: 'Volume 50%', value: 'vol_50', emoji: '🔉' },
      { label: 'Volume 100%', value: 'vol_100', emoji: '🔊' },
      { label: 'Volume 130%', value: 'vol_130', emoji: '📢' },
      { label: 'Loop: Off', value: 'loop_off', emoji: '➡️' },
      { label: 'Loop: Current Track', value: 'loop_track', emoji: '🔂' },
      { label: 'Loop: Whole Queue', value: 'loop_queue', emoji: '🔁' },
    ]);

  return new ActionRowBuilder().addComponents(select);
}

module.exports = {
  buildMusicControlRow,
  buildMusicQuickSelect,
};
