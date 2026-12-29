'use strict';

const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
} = require('discord.js');
const { clearGuildChannelReferences } = require('../db/repository');
const { logModAction } = require('./auditLog');
const { getTtsSession, unbindTtsTempChannel } = require('./tts');
const { invalidateChatterCache } = require('../social/cache');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const NUKE_CONFIRM_TTL_MS = 30_000;
const MAX_PENDING_NUKES = 200;
const NUKEABLE_TYPES = new Set([
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildForum,
]);

const pendingNukes = new Map();

function prunePendingNukes(now = Date.now()) {
  for (const [token, entry] of pendingNukes.entries()) {
    if (entry.expiresAt <= now) pendingNukes.delete(token);
  }
  while (pendingNukes.size >= MAX_PENDING_NUKES) {
    const oldest = pendingNukes.keys().next().value;
    if (!oldest) break;
    pendingNukes.delete(oldest);
  }
}

function validateNukeTarget(guild, channel, actor) {
  if (!actor?.permissions?.has(PermissionFlagsBits.ManageChannels)) {
    return { ok: false, error: 'You need **Manage Channels** permission to nuke a channel.' };
  }
  const botMember = guild?.members?.me;
  if (botMember && !botMember.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return { ok: false, error: 'Bot is missing **Manage Channels** permission.' };
  }
  if (!channel || !NUKEABLE_TYPES.has(channel.type)) {
    return { ok: false, error: 'Only text, announcement, or forum channels can be nuked.' };
  }
  if (channel.id === guild.rulesChannelId) {
    return { ok: false, error: 'Cannot nuke the server **Rules** channel.' };
  }
  if (channel.id === guild.publicUpdatesChannelId) {
    return { ok: false, error: 'Cannot nuke the server **Community Updates** channel.' };
  }
  if (channel.id === guild.systemChannelId) {
    return { ok: false, error: 'Cannot nuke the server **System Messages** channel.' };
  }
  return { ok: true };
}

function buildNukeConfirmPayload({ guild, channel, ownerId, reason = 'Channel nuke', ephemeral = true }) {
  prunePendingNukes();
  const token = crypto.randomBytes(6).toString('hex');
  pendingNukes.set(token, {
    guildId: guild.id,
    channelId: channel.id,
    channelName: channel.name,
    ownerId,
    reason: String(reason || 'Channel nuke').slice(0, 300),
    expiresAt: Date.now() + NUKE_CONFIRM_TTL_MS,
  });

  const overwriteCount = channel.permissionOverwrites?.cache?.size || 0;
  const parentName = channel.parent?.name || 'No category';

  const container = buildContainer({
    color: COLORS.DANGER,
    header: '## Confirm Channel Nuke',
    sections: [
      `This will **permanently delete** <#${channel.id}> (\`${channel.name}\`) and recreate it with identical permissions, topic, slowmode, and position.\n\n**Category:** ${parentName}\n**Permission overwrites:** \`${overwriteCount}\`\n**Reason:** ${String(reason || 'Channel nuke').slice(0, 200)}`,
    ],
    footer: 'Expires in 30 seconds · All chat history will be wiped',
  });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`nuke_confirm:${token}`)
      .setLabel('Confirm Nuke')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`nuke_cancel:${token}`)
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Secondary)
  );

  return { ...v2Payload({ container, actionRows: [row], ephemeral }), allowedMentions: { parse: [] } };
}

async function executeChannelNuke(guild, channel, { actor, reason = 'Channel nuke' }) {
  const oldId = channel.id;
  const oldName = channel.name;
  const oldPos = channel.rawPosition;
  const oldParentId = channel.parentId || null;
  const cleanReason = String(reason || 'Channel nuke').slice(0, 300);

  const cloned = await channel.clone({
    position: oldPos,
    reason: `Nuked by ${actor.user.tag}: ${cleanReason}`,
  });

  if (oldParentId && cloned.parentId !== oldParentId) {
    await cloned.setParent(oldParentId, { lockPermissions: false }).catch(() => {});
  }
  await cloned.setPosition(oldPos).catch(() => {});

  const resetLabels = await clearGuildChannelReferences(guild.id, oldId).catch(() => []);
  if (getTtsSession(guild.id)?.boundChannelId === oldId) {
    unbindTtsTempChannel(guild.id);
    resetLabels.push('Temp TTS Channel');
  }
  invalidateChatterCache(guild.id);

  await channel.delete(`Nuked by ${actor.user.tag}: ${cleanReason}`);

  const resetNote = resetLabels.length > 0
    ? `\n**Reset configs:** ${resetLabels.join(', ')} *(reconfigure if needed)*`
    : '';
  const notice = buildContainer({
    color: COLORS.DANGER,
    header: '## Channel Nuked',
    sections: [
      `All chat history has been cleared and this channel was recreated with identical permissions, topic, slowmode, and position.\n**By:** ${actor.user} · **Reason:** ${cleanReason}${resetNote}`,
    ],
    footer: `Former ID: ${oldId}`,
  });
  await cloned.send({ ...v2Payload({ container: notice }), allowedMentions: { parse: [] } }).catch(() => {});

  void logModAction(guild, {
    action: 'Channel Nuke',
    moderator: `${actor.user} (\`${actor.id}\`)`,
    target: `#${oldName}`,
    detail: `Recreated as <#${cloned.id}>`,
    reason: cleanReason,
    color: COLORS.DANGER,
  });

  return { ok: true, cloned, oldName };
}

async function handleNukeButton(interaction) {
  const id = interaction.customId;
  if (!id.startsWith('nuke_confirm:') && !id.startsWith('nuke_cancel:')) return false;

  const isConfirm = id.startsWith('nuke_confirm:');
  const token = id.slice(isConfirm ? 'nuke_confirm:'.length : 'nuke_cancel:'.length);
  const entry = pendingNukes.get(token);

  if (!entry || entry.expiresAt <= Date.now()) {
    pendingNukes.delete(token);
    await interaction.update({
      ...v2Payload({
        container: buildContainer({
          color: COLORS.NEUTRAL,
          header: '## Expired',
          sections: ['Nuke confirmation has expired. Run the command again.'],
        }),
        actionRows: [],
      }),
    }).catch(() => {});
    return true;
  }

  if (interaction.user.id !== entry.ownerId) {
    await interaction.reply({ content: 'Only the staff member who requested this nuke can confirm it.', flags: EPHEMERAL }).catch(() => {});
    return true;
  }

  pendingNukes.delete(token);
  if (!isConfirm) {
    await interaction.update({
      ...v2Payload({
        container: buildContainer({
          color: COLORS.NEUTRAL,
          header: '## Cancelled',
          sections: ['Channel nuke cancelled.'],
        }),
        actionRows: [],
      }),
    }).catch(() => {});
    return true;
  }

  const targetChannel = interaction.guild.channels.cache.get(entry.channelId);
  const check = validateNukeTarget(interaction.guild, targetChannel, interaction.member);
  if (!check.ok) {
    await interaction.update({
      ...v2Payload({
        container: buildContainer({
          color: COLORS.DANGER,
          header: '## Nuke Blocked',
          sections: [check.error],
        }),
        actionRows: [],
      }),
    }).catch(() => {});
    return true;
  }

  const sameChannel = interaction.channelId === targetChannel.id;
  await interaction.deferUpdate().catch(() => {});
  try {
    const res = await executeChannelNuke(interaction.guild, targetChannel, {
      actor: interaction.member,
      reason: entry.reason,
    });
    if (!sameChannel) {
      await interaction.editReply({
        ...v2Payload({
          container: buildContainer({
            color: COLORS.SUCCESS,
            header: '## Channel Nuked',
            sections: [`\`#${res.oldName}\` was wiped and recreated as <#${res.cloned.id}>.`],
          }),
          actionRows: [],
        }),
      }).catch(() => {});
    }
  } catch (err) {
    await interaction.editReply({
      ...v2Payload({
        container: buildContainer({
          color: COLORS.DANGER,
          header: '## Nuke Failed',
          sections: [String(err.message || err).slice(0, 500)],
        }),
        actionRows: [],
      }),
    }).catch(() => {});
  }
  return true;
}

module.exports = {
  NUKEABLE_TYPES,
  buildNukeConfirmPayload,
  executeChannelNuke,
  handleNukeButton,
  validateNukeTarget,
};
