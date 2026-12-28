'use strict';

const { Events } = require('discord.js');
const { getCachedGuildSettings } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  name: Events.GuildMemberRemove,

  async execute(member) {
    try {
      const settings = await getCachedGuildSettings(member.guild.id);
      if (!settings?.audit_log_channel_id) return;

      const logChannel = member.guild.channels.cache.get(settings.audit_log_channel_id);
      if (!logChannel || !logChannel.isTextBased()) return;

      const container = buildContainer({
        color: COLORS.NEUTRAL,
        header: '## Member Left',
        thumbnailUrl: member.user.displayAvatarURL({ size: 256 }),
        sections: [`**Member** ${member.user.tag} (\`${member.id}\`)\n**Remaining** \`${member.guild.memberCount}\``],
        footer: 'Audit Log',
      });

      await logChannel.send(v2Payload({ container }));
    } catch (error) {
      console.error('[audit:guildMemberRemove]', error.message);
    }
  },
};
