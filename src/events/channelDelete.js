'use strict';

const { Events } = require('discord.js');
const { clearGuildChannelReferences } = require('../db/repository');
const { logChannelEvent } = require('../features/auditLog');
const { getTtsSession, unbindTtsTempChannel } = require('../features/tts');
const { invalidateChatterCache } = require('../social/cache');

module.exports = {
  name: Events.ChannelDelete,

  async execute(channel) {
    if (channel?.guild?.id) {
      await clearGuildChannelReferences(channel.guild.id, channel.id).catch(() => {});
      if (getTtsSession(channel.guild.id)?.boundChannelId === channel.id) {
        unbindTtsTempChannel(channel.guild.id);
      }
      invalidateChatterCache(channel.guild.id);
    }
    await logChannelEvent('delete', channel);
  },
};
