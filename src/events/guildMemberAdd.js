'use strict';

const { Events } = require('discord.js');
const { getGuildSettings } = require('../db/repository');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  name: Events.GuildMemberAdd,

  async execute(member) {
    try {
      const settings = await getGuildSettings(member.guild.id);
      if (!settings) return;

      if (settings.auto_role_id) {
        try {
          await member.roles.add(settings.auto_role_id, 'Join auto-role');
        } catch (roleError) {
          console.error('[autorole] Failed to assign join role:', roleError.message);
        }
      }

      if (!settings.welcome_channel_id) return;

      const channel = member.guild.channels.cache.get(settings.welcome_channel_id);
      if (!channel || !channel.isTextBased()) return;

      const template =
        settings.welcome_message ||
        'Haloo {user}, selamat datang di **{server}**! Santai aja di sini, kamu member ke-#{memberCount} kita 🎉';

      const description = template
        .replaceAll('{user}', `${member}`)
        .replaceAll('{server}', member.guild.name)
        .replaceAll('{memberCount}', String(member.guild.memberCount));

      const container = buildContainer({
        color: COLORS.SUCCESS,
        header: `## 👋 Welcome to ${member.guild.name}\n${description}`,
        thumbnailUrl: member.user.displayAvatarURL({ size: 256 }),
        footer: `Member #${member.guild.memberCount} • User ID: ${member.id}`,
      });

      await channel.send(v2Payload({ container }));
    } catch (error) {
      console.error('[welcome] Failed to send welcome message:', error.message);
    }
  },
};
