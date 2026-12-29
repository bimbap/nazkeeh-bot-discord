'use strict';

const { logModAction } = require('../auditLog');
const { checkModHierarchy } = require('../../utils/permissions');
const { COLORS, EPHEMERAL } = require('../../ui/v2');
const {
  CONFIRM_REQUIRED_ACTIONS,
  buildResultPayload,
  cloneCategoryFull,
  pendingConfirmations,
  summarizeStepResult,
} = require('./handlers/shared');
const { executeChannelRoleAction } = require('./handlers/channelRole');
const { executeModerationAction } = require('./handlers/moderation');
const { executeCommunityAction } = require('./handlers/community');

async function executeStaffOrder(message, parsed, context = {}) {
  const guild = message.guild;
  const actor = message.member;
  const perms = actor?.permissions;
  const action = String(parsed.action || '');
  const requirePerm = (bit, label) => (!perms?.has(bit) ? `Kamu nggak punya permission **${label}** buat aksi ini.` : null);
  const requireBotPerm = (bit, label) => (
    guild.members?.me && !guild.members.me.permissions.has(bit)
      ? `Bot nggak punya permission **${label}** buat aksi ini.`
      : null
  );
  const respond = (title, body, color = COLORS.SUCCESS, footer = 'Staff Command') => {
    if (context.collect) return summarizeStepResult(title, body, color);
    return message.reply(buildResultPayload(title, body, color, footer));
  };

  const ctx = { message, guild, actor, action, parsed, context, requirePerm, requireBotPerm, respond };

  const comm = await executeCommunityAction(ctx);
  if (comm.handled) return comm.result;

  const chRole = await executeChannelRoleAction(ctx);
  if (chRole.handled) return chRole.result;

  const mod = await executeModerationAction(ctx);
  if (mod.handled) return mod.result;

  return respond('Unsupported Action', 'Perintah belum dikenali. Coba `@Bot perintah list` untuk melihat semua aksi.', COLORS.WARNING);
}

async function executeStaffPlan(message, parsed) {
  if (!Array.isArray(parsed?.steps) || parsed.steps.length <= 1) {
    const single = Array.isArray(parsed?.steps) ? parsed.steps[0] : parsed;
    return executeStaffOrder(message, single);
  }

  const state = { lastCreatedRoleId: null, lastCreatedChannelId: null };
  const summaries = [];
  const steps = parsed.steps.slice(0, 5);

  for (let i = 0; i < steps.length; i += 1) {
    const step = { ...steps[i] };
    if (CONFIRM_REQUIRED_ACTIONS.has(step.action)) {
      await executeStaffOrder(message, step, { collect: false, state });
      summaries.push(`\`${i + 1}.\` **${step.action}** — menunggu konfirmasi 30s`);
      continue;
    }
    if (!step.roleId && !step.roleRef && state.lastCreatedRoleId && ['role_add', 'role_remove', 'role_edit', 'role_align'].includes(step.action)) {
      step.roleId = state.lastCreatedRoleId;
      step.roleRef = state.lastCreatedRoleId;
    }
    if (!step.channelId && !step.channelRef && state.lastCreatedChannelId && ['channel_edit', 'lock', 'unlock', 'slowmode', 'say', 'announce', 'poll_create'].includes(step.action)) {
      step.channelId = state.lastCreatedChannelId;
      step.channelRef = state.lastCreatedChannelId;
    }
    try {
      const res = await executeStaffOrder(message, step, { collect: true, state });
      const title = res?.title || step.action;
      const body = res?.body ? String(res.body).replace(/\n/g, ' · ').slice(0, 140) : 'Done';
      summaries.push(`\`${i + 1}.\` **${title}** — ${body}`);
    } catch (err) {
      summaries.push(`\`${i + 1}.\` **${step.action} Failed** — \`${String(err.message).slice(0, 120)}\``);
    }
  }

  return message.reply(buildResultPayload(`Executed ${steps.length} Steps`, summaries.join('\n'), COLORS.BRAND, 'Staff Multi-Step Plan'));
}

async function handleStaffOrderButton(interaction) {
  const id = interaction.customId;
  if (!id.startsWith('staff_confirm:') && !id.startsWith('staff_cancel:')) return false;

  const isConfirm = id.startsWith('staff_confirm:');
  const token = id.slice(isConfirm ? 'staff_confirm:'.length : 'staff_cancel:'.length);
  const entry = pendingConfirmations.get(token);

  if (!entry || entry.expiresAt <= Date.now()) {
    pendingConfirmations.delete(token);
    await interaction.update(buildResultPayload('Expired', 'Konfirmasi sudah kedaluwarsa.', COLORS.NEUTRAL)).catch(() => {});
    return true;
  }

  if (interaction.user.id !== entry.ownerId) {
    await interaction.reply({ content: 'Hanya staff peminta yang bisa konfirmasi aksi ini.', flags: EPHEMERAL }).catch(() => {});
    return true;
  }

  pendingConfirmations.delete(token);
  if (!isConfirm) {
    await interaction.update(buildResultPayload('Cancelled', 'Aksi dibatalkan.', COLORS.NEUTRAL)).catch(() => {});
    return true;
  }

  if (entry.action === 'ban') {
    const targetMember = await interaction.guild.members.fetch(entry.targetId).catch(() => null);
    if (!targetMember?.bannable) {
      await interaction.update(buildResultPayload('Ban Failed', 'Member sudah keluar atau bot nggak bisa ban.', COLORS.DANGER)).catch(() => {});
      return true;
    }
    await targetMember.ban({ reason: entry.reason });
    void logModAction(interaction.guild, { action: 'Ban', moderator: `${interaction.user}`, target: `${entry.targetTag} (<@${entry.targetId}>)`, targetUser: targetMember.user, duration: 'Permanent', reason: entry.reason, color: COLORS.DANGER });
    await interaction.update(buildResultPayload('Member Banned', `<@${entry.targetId}> (\`${entry.targetTag}\`) berhasil di-ban.`)).catch(() => {});
    return true;
  }

  if (entry.action === 'channel_delete') {
    const ch = interaction.guild.channels.cache.get(entry.channelId);
    if (!ch) {
      await interaction.update(buildResultPayload('Delete Failed', 'Channel sudah tidak ada.', COLORS.WARNING)).catch(() => {});
      return true;
    }
    await ch.delete(`Deleted by ${interaction.user.tag}`);
    await interaction.update(buildResultPayload('Channel Deleted', `Channel \`${entry.channelName}\` berhasil dihapus.`)).catch(() => {});
    return true;
  }

  if (entry.action === 'role_delete') {
    const role = interaction.guild.roles.cache.get(entry.roleId);
    if (!role) {
      await interaction.update(buildResultPayload('Delete Failed', 'Role sudah tidak ada.', COLORS.WARNING)).catch(() => {});
      return true;
    }
    if (interaction.user.id !== interaction.guild.ownerId && role.position >= interaction.member.roles.highest.position) {
      await interaction.update(buildResultPayload('Role Error', 'Role setara/lebih tinggi dari role kamu.', COLORS.DANGER)).catch(() => {});
      return true;
    }
    await role.delete(`Deleted by ${interaction.user.tag}`);
    await interaction.update(buildResultPayload('Role Deleted', `Role \`${entry.roleName}\` berhasil dihapus.`)).catch(() => {});
    return true;
  }

  if (entry.action === 'category_clone') {
    const sourceCat = interaction.guild.channels.cache.get(entry.categoryId);
    if (!sourceCat) {
      await interaction.update(buildResultPayload('Clone Failed', 'Kategori asal sudah tidak ada.', COLORS.WARNING)).catch(() => {});
      return true;
    }
    await interaction.deferUpdate().catch(() => {});
    const res = await cloneCategoryFull(interaction.guild, sourceCat, {
      newName: entry.newName,
      actorTag: interaction.user.tag,
    });
    const capNote = res.capped ? ' *(maks 25 channel per clone)*' : '';
    const failNote = res.failedCount ? ` · \`${res.failedCount}\` gagal` : '';
    void logModAction(interaction.guild, {
      action: 'Category Clone',
      moderator: `${interaction.user}`,
      detail: `Cloned \`${sourceCat.name}\` → \`${res.category.name}\` (${res.clonedCount}/${res.totalChildren} channels)`,
      color: COLORS.BRAND,
    });
    await interaction.editReply(buildResultPayload(
      'Category Cloned',
      `**Category:** \`${res.category.name}\` (<#${res.category.id}>)\n**Cloned channels:** \`${res.clonedCount}/${res.totalChildren}\`${failNote}${capNote}\n**Permissions:** Copied from \`${sourceCat.name}\`.`
    )).catch(() => {});
    return true;
  }

  if (entry.action === 'voice_mute_all') {
    const targetVc = interaction.guild.channels.cache.get(entry.channelId);
    if (!targetVc) {
      await interaction.update(buildResultPayload('Voice Mute Failed', 'Voice channel sudah tidak ada.', COLORS.WARNING)).catch(() => {});
      return true;
    }
    await interaction.deferUpdate().catch(() => {});
    const actor = interaction.member;
    const members = [...targetVc.members.values()].filter((m) => !m.user?.bot && m.id !== actor.id);
    let updated = 0;
    let skipped = 0;
    for (const m of members) {
      if (!checkModHierarchy(actor, m.id, m, interaction.guild).ok) { skipped += 1; continue; }
      const ok = await m.voice.setMute(true, `Bulk mute by ${interaction.user.tag}`).then(() => true).catch(() => false);
      if (ok) updated += 1;
      else skipped += 1;
    }
    void logModAction(interaction.guild, {
      action: 'Voice Mute All',
      moderator: `${interaction.user}`,
      detail: `Muted \`${updated}\` member(s) in <#${targetVc.id}>${skipped ? ` (${skipped} skipped)` : ''}`,
      color: COLORS.WARNING,
    });
    await interaction.editReply(buildResultPayload(
      'Voice Mute All',
      `Berhasil mute \`${updated}\` member di <#${targetVc.id}>${skipped ? ` (\`${skipped}\` dilewati)` : ''}.`
    )).catch(() => {});
    return true;
  }

  return true;
}

module.exports = {
  buildResultPayload,
  executeStaffOrder,
  executeStaffPlan,
  handleStaffOrderButton,
};
