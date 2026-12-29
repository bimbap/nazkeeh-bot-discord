'use strict';

const { Events } = require('discord.js');
const { logMemberUpdate } = require('../features/auditLog');
const { getCachedGuildSettings } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  name: Events.GuildMemberUpdate,

  async execute(oldMember, newMember) {
    void logMemberUpdate(oldMember, newMember);
    try {
      const wasBoosting = Boolean(oldMember?.premiumSince);
      const isBoosting = Boolean(newMember?.premiumSince);
      if (wasBoosting === isBoosting) return;

      const settings = await getCachedGuildSettings(newMember.guild.id);
      if (!settings) return;

      const roleId = settings.booster_role_id;
      const botMember = newMember.guild.members.me;
      if (roleId) {
        const role = newMember.guild.roles.cache.get(roleId);
        if (role && !role.managed && (!botMember || role.position < botMember.roles.highest.position)) {
          if (isBoosting) {
            await newMember.roles.add(role, 'Server booster reward').catch(() => {});
          } else {
            await newMember.roles.remove(role, 'Server boost ended').catch(() => {});
          }
        }
      }

      if (isBoosting && settings.booster_channel_id) {
        const ch = newMember.guild.channels.cache.get(settings.booster_channel_id);
        if (ch && ch.isTextBased()) {
          const template =
            settings.booster_message ||
            'Thank you {user} for boosting **{server}**.';
          const text = template
            .replaceAll('{user}', `${newMember}`)
            .replaceAll('{server}', newMember.guild.name);
          const container = buildContainer({
            color: COLORS.GOLD,
            header: '## New Server Boost',
            thumbnailUrl: newMember.user.displayAvatarURL({ size: 256 }),
            sections: [roleId ? `${text}\nGranted <@&${roleId}>.` : text],
            footer: `Boosts: ${newMember.guild.premiumSubscriptionCount || 0}`,
          });
          await ch.send({
            ...v2Payload({ container }),
            allowedMentions: { parse: [], users: [newMember.id] },
          }).catch(() => {});
        }
      }
    } catch (error) {
      console.error('[booster]', error.message);
    }
  },
};
