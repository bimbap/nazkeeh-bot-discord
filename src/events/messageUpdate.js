'use strict';

const { Events } = require('discord.js');
const { recordEditedMessage } = require('../features/snipe');
const { getCachedGuildSettings } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  name: Events.MessageUpdate,

  async execute(oldMessage, newMessage) {
    if (!newMessage.guild || newMessage.author?.bot) return;
    if (oldMessage.content === newMessage.content) return;
    recordEditedMessage(oldMessage, newMessage);

    try {
      const settings = await getCachedGuildSettings(newMessage.guild.id);
      if (!settings?.audit_log_channel_id) return;

      const logChannel = newMessage.guild.channels.cache.get(settings.audit_log_channel_id);
      if (!logChannel || !logChannel.isTextBased()) return;

      const before = oldMessage.content ? oldMessage.content.slice(0, 900) : '*Uncached or empty.*';
      const after = newMessage.content ? newMessage.content.slice(0, 900) : '*Empty.*';

      const container = buildContainer({
        color: COLORS.WARNING,
        header: '## Message Edited',
        sections: [
          `**Author** ${newMessage.author.tag} (\`${newMessage.author.id}\`)\n**Channel** ${newMessage.channel} · [Jump](${newMessage.url})`,
          `**Before**\n${before}`,
          `**After**\n${after}`,
        ],
        footer: 'Audit Log',
      });

      await logChannel.send(v2Payload({ container }));
    } catch (error) {
      console.error('[audit:messageUpdate]', error.message);
    }
  },
};
