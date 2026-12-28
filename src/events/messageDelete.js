'use strict';

const { Events } = require('discord.js');
const { recordDeletedMessage } = require('../features/snipe');
const { getCachedGuildSettings } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  name: Events.MessageDelete,

  async execute(message) {
    if (!message.guild || message.author?.bot) return;
    recordDeletedMessage(message);

    try {
      const settings = await getCachedGuildSettings(message.guild.id);
      if (!settings?.audit_log_channel_id) return;

      const logChannel = message.guild.channels.cache.get(settings.audit_log_channel_id);
      if (!logChannel || !logChannel.isTextBased()) return;

      const content = message.content
        ? message.content.slice(0, 1000)
        : '*No text content or uncached message.*';

      const container = buildContainer({
        color: COLORS.DANGER,
        header: '## Message Deleted',
        sections: [
          `**Author** ${message.author ? `${message.author.tag} (\`${message.author.id}\`)` : 'Unknown'}\n**Channel** ${message.channel}`,
          content,
        ],
        footer: 'Audit Log',
      });

      await logChannel.send(v2Payload({ container }));
    } catch (error) {
      console.error('[audit:messageDelete]', error.message);
    }
  },
};
