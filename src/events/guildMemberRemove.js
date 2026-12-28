'use strict';

const { Events } = require('discord.js');
const { getGuildSettings } = require('../db/repository');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  name: Events.GuildMemberRemove,

  async execute(member) {
    try {
      const settings = await getGuildSettings(member.guild.id);
      if (!settings?.audit_log_channel_id) return;

      const logChannel = member.guild.channels.cache.get(settings.audit_log_channel_id);
      if (!logChannel || !logChannel.isTextBased()) return;

      const container = buildContainer({
        color: COLORS.NEUTRAL,
        header: `## 📤 Member Left\n**Member:** ${member.user.tag} (\`${member.id}\`)`,
        thumbnailUrl: member.user.displayAvatarURL({ size: 256 }),
        sections: [`**Remaining Members:** \`${member.guild.memberCount}\``],
        footer: 'Audit Log • Member Leave',
      });

      await logChannel.send(v2Payload({ container }));
    } catch (error) {
      console.error('[audit:guildMemberRemove]', error.message);
    }
  },
};
