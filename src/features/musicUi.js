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
      .setLabel('Pause')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_skip')
      .setLabel('Skip')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('music_shuffle')
      .setLabel('Shuffle')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_stop')
      .setLabel('Stop')
      .setStyle(ButtonStyle.Danger)
  );
}

function buildMusicQuickSelect() {
  const select = new StringSelectMenuBuilder()
    .setCustomId('music_quick')
    .setPlaceholder('Audio controls')
    .addOptions([
      { label: 'Volume 50%', value: 'vol_50' },
      { label: 'Volume 100%', value: 'vol_100' },
      { label: 'Volume 130%', value: 'vol_130' },
      { label: 'Loop: Off', value: 'loop_off' },
      { label: 'Loop: Track', value: 'loop_track' },
      { label: 'Loop: Queue', value: 'loop_queue' },
    ]);

  return new ActionRowBuilder().addComponents(select);
}

module.exports = {
  buildMusicControlRow,
  buildMusicQuickSelect,
};
