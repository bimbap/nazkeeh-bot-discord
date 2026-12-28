'use strict';

const { Events } = require('discord.js');
const { savePersistedRoles } = require('../db/repository');
const { getCachedGuildSettings } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  name: Events.GuildMemberRemove,

  async execute(member) {
    try {
      const settings = await getCachedGuildSettings(member.guild.id);
      if (!settings) return;

      if (settings.role_persist_enabled && !member.user.bot) {
        const roleIds = member.roles.cache
          .filter((r) => !r.managed && r.id !== member.guild.id)
          .map((r) => r.id);
        await savePersistedRoles(member.guild.id, member.id, roleIds).catch(() => {});
      }

      const joinedNote = member.joinedTimestamp
        ? `\n**Joined** <t:${Math.floor(member.joinedTimestamp / 1000)}:R>`
        : '';

      if (settings.goodbye_channel_id) {
        const byeChannel = member.guild.channels.cache.get(settings.goodbye_channel_id);
        if (byeChannel && byeChannel.isTextBased()) {
          const template =
            settings.goodbye_message ||
            '**{user}** left **{server}**. Remaining members: {memberCount}.';
          const description = template
            .replaceAll('{user}', member.user.tag)
            .replaceAll('{server}', member.guild.name)
            .replaceAll('{memberCount}', String(member.guild.memberCount));
          const byeContainer = buildContainer({
            color: COLORS.NEUTRAL,
            header: '## Goodbye',
            thumbnailUrl: member.user.displayAvatarURL({ size: 256 }),
            sections: [`${description}${joinedNote}`],
            footer: `ID ${member.id}`,
          });
          await byeChannel.send(v2Payload({ container: byeContainer })).catch(() => {});
        }
      }

      if (!settings.audit_log_channel_id) return;
      const logChannel = member.guild.channels.cache.get(settings.audit_log_channel_id);
      if (!logChannel || !logChannel.isTextBased()) return;

      const container = buildContainer({
        color: COLORS.NEUTRAL,
        header: '## Member Left',
        thumbnailUrl: member.user.displayAvatarURL({ size: 256 }),
        sections: [`**Member** ${member.user.tag} (\`${member.id}\`)\n**Remaining** \`${member.guild.memberCount}\`${joinedNote}`],
        footer: 'Audit Log',
      });

      await logChannel.send(v2Payload({ container }));
    } catch (error) {
      console.error('[audit:guildMemberRemove]', error.message);
    }
  },
};
