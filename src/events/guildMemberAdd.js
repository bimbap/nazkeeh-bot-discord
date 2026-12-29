'use strict';

const { Events } = require('discord.js');
const {
  getAutoroles,
  getPersistedRoles,
  schedulePendingAutorole,
} = require('../db/repository');
const { logMemberJoin } = require('../features/auditLog');
const { getCachedGuildSettings } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  name: Events.GuildMemberAdd,

  async execute(member) {
    try {
      const settings = await getCachedGuildSettings(member.guild.id);
      void logMemberJoin(member);
      if (!settings) return;

      const botMember = member.guild.members.me;
      const canGrantRole = (role) =>
        role &&
        !role.managed &&
        role.id !== member.guild.id &&
        !(botMember && role.position >= botMember.roles.highest.position);

      if (settings.auto_role_id && !member.user.bot) {
        const legacyRole = member.guild.roles.cache.get(settings.auto_role_id);
        if (canGrantRole(legacyRole)) {
          await member.roles.add(legacyRole, 'Join auto-role').catch((roleError) => {
            console.error('[autorole] Failed to assign legacy join role:', roleError.message);
          });
        }
      }

      const multiRoles = await getAutoroles(member.guild.id).catch(() => []);
      for (const entry of multiRoles) {
        if (entry.humans_only && member.user.bot) continue;
        const role = member.guild.roles.cache.get(entry.role_id);
        if (!canGrantRole(role) || member.roles.cache.has(role.id)) continue;

        if (entry.delay_minutes > 0) {
          const grantAt = new Date(Date.now() + entry.delay_minutes * 60_000);
          await schedulePendingAutorole(member.guild.id, member.id, role.id, grantAt).catch(() => {});
        } else {
          await member.roles.add(role, 'Join auto-role').catch(() => {});
        }
      }

      if (settings.role_persist_enabled && !member.user.bot) {
        const savedIds = await getPersistedRoles(member.guild.id, member.id).catch(() => []);
        const validRoles = savedIds
          .map((id) => member.guild.roles.cache.get(id))
          .filter((r) => canGrantRole(r) && !member.roles.cache.has(r.id));
        if (validRoles.length > 0) {
          await member.roles.add(validRoles, 'Role persist restore').catch(() => {});
        }
      }

      if (!settings.welcome_channel_id) return;

      const channel = member.guild.channels.cache.get(settings.welcome_channel_id);
      if (!channel || !channel.isTextBased()) return;

      const template =
        settings.welcome_message ||
        'Welcome {user} to **{server}**. You are member #{memberCount}.';

      const description = template
        .replaceAll('{user}', `${member}`)
        .replaceAll('{server}', member.guild.name)
        .replaceAll('{memberCount}', String(member.guild.memberCount));

      const container = buildContainer({
        color: COLORS.SUCCESS,
        header: `## Welcome — ${member.guild.name}\n${description}`,
        thumbnailUrl: member.user.displayAvatarURL({ size: 256 }),
        footer: `Member #${member.guild.memberCount} · ID ${member.id}`,
      });

      await channel.send({
        ...v2Payload({ container }),
        allowedMentions: { parse: [], users: [member.id] },
      });
    } catch (error) {
      console.error('[welcome] Failed to send welcome message:', error.message);
    }
  },
};
