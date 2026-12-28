'use strict';

const { Events } = require('discord.js');
const { handleStarReaction } = require('../features/starboard');

module.exports = {
  name: Events.MessageReactionRemove,
  async execute(reaction) {
    await handleStarReaction(reaction);
  },
};
