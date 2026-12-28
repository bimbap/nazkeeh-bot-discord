'use strict';

const { EmbedBuilder } = require('discord.js');

const COLORS = {
  BRAND: 0x5865f2,
  SUCCESS: 0x2ecc71,
  WARNING: 0xf39c12,
  DANGER: 0xe74c3c,
  MUSIC: 0x1db954,
  GOLD: 0xf1c40f,
  NEUTRAL: 0x2b2d31,
};

const DIVIDER = '──────────────────────────';

function createEmbed(color = COLORS.BRAND) {
  return new EmbedBuilder().setColor(color).setTimestamp();
}

module.exports = {
  COLORS,
  DIVIDER,
  createEmbed,
};
