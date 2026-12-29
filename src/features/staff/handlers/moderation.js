'use strict';

const { ChannelType, PermissionFlagsBits } = require('discord.js');
const {
  addWarning,
  adjustUserXp,
  clearWarnings,
  clearXpBoost,
  createTempBan,
  getWarnings,
  resetUserDaily,
  setUserXp,
  setXpBoost,
} = require('../../../db/repository');
const { logModAction } = require('../../auditLog');
const { getActiveXpBoost, sendLevelUpAnnouncement, syncMemberLevelRoles } = require('../../leveling');
const { getCachedGuildSettings, invalidateChatterCache } = require('../../../social/cache');
const { checkModHierarchy } = require('../../../utils/permissions');
const { COLORS, buildContainer, v2Payload } = require('../../../ui/v2');
const { resolveGuildChannel, resolveGuildMember } = require('../parser');
const {
  formatMinutesLabel,
  listVoiceChannelNames,
  queueConfirmation,
  resolveMemberList,
  resolveTargetTextChannel,
} = require('./shared');

async function executeModerationAction({
  message,
  guild,
  actor,
  action,
  parsed,
  requirePerm,
  requireBotPerm,
  respond,
}) {
  if (action === 'xp_boost') {
    const canXp =
      actor?.permissions?.has(PermissionFlagsBits.ModerateMembers) ||
      actor?.permissions?.has(PermissionFlagsBits.ManageGuild);
    if (!canXp) return { handled: true, result: respond('Permission Denied', 'Kamu butuh permission **Moderate Members** atau **Manage Server** buat atur XP boost.', COLORS.DANGER) };
    const mode = ['start', 'stop', 'status'].includes(parsed.mode) ? parsed.mode : 'start';
    if (mode === 'status') {
      const settings = await getCachedGuildSettings(guild.id).catch(() => null);
      const boost = getActiveXpBoost(settings);
      const body = boost.active
        ? `**Multiplier:** \`${boost.multiplier}x\`${boost.label ? `\n**Event:** ${boost.label}` : ''}\n**Ends:** <t:${Math.floor(boost.expiresAt.getTime() / 1000)}:R>`
        : 'Belum ada event XP boost aktif (`1x`).';
      return { handled: true, result: respond('XP Boost Status', body, boost.active ? COLORS.GOLD : COLORS.BRAND) };
    }
    if (mode === 'stop') {
      await clearXpBoost(guild.id);
      invalidateChatterCache(guild.id);
      void logModAction(guild, {
        action: 'XP Boost Stop',
        moderator: `${message.author}`,
        target: 'Server-wide',
        detail: 'Reset to 1x',
        reason: 'Moderator stopped XP boost event',
        color: COLORS.WARNING,
      });
      return { handled: true, result: respond('XP Boost Event Stopped', 'Multiplier XP server balik normal (`1x`).', COLORS.WARNING) };
    }
    const mult = Math.min(5, Math.max(1.5, Number(parsed.multiplier) || 2));
    const mins = Math.min(10080, Math.max(5, Math.floor(Number(parsed.durationMinutes) || 60)));
    const label = parsed.label ? String(parsed.label).trim().slice(0, 80) : null;
    const expiresAt = new Date(Date.now() + mins * 60_000);
    await setXpBoost(guild.id, { multiplier: mult, expiresAt, label });
    invalidateChatterCache(guild.id);
    const expTs = Math.floor(expiresAt.getTime() / 1000);
    const eventBody = `**Multiplier:** \`${mult}x\`${label ? `\n**Event:** ${label}` : ''}\n**Ends:** <t:${expTs}:F> (<t:${expTs}:R>)`;
    let announcedLine = '';
    if (parsed.channelId) {
      const announceCh = await resolveTargetTextChannel(guild, parsed.channelId, null, message);
      if (announceCh && announceCh.id !== message.channel.id && announceCh.isTextBased()) {
        const announceContainer = buildContainer({
          color: COLORS.GOLD,
          header: '## XP Boost Event Active',
          sections: [eventBody],
          footer: `Started by ${message.author.tag}`,
        });
        await announceCh.send({ ...v2Payload({ container: announceContainer }), allowedMentions: { parse: [] } }).catch(() => {});
        announcedLine = `\n**Announced:** <#${announceCh.id}>`;
      }
    }
    void logModAction(guild, {
      action: 'XP Boost Start',
      moderator: `${message.author}`,
      target: 'Server-wide',
      detail: `${mult}x · ends <t:${expTs}:R>${label ? ` (${label})` : ''}`,
      reason: label || 'Event XP boost',
      color: COLORS.GOLD,
    });
    return {
      handled: true,
      result: respond('XP Boost Event Active', `${eventBody}${announcedLine}`, COLORS.GOLD),
    };
  }

  if (action === 'daily_reset') {
    const canXp =
      actor?.permissions?.has(PermissionFlagsBits.ModerateMembers) ||
      actor?.permissions?.has(PermissionFlagsBits.ManageGuild);
    if (!canXp) return { handled: true, result: respond('Permission Denied', 'Kamu butuh permission **Moderate Members** atau **Manage Server** buat reset daily.', COLORS.DANGER) };
    const targetMember = await resolveGuildMember(guild, parsed.targetUserId || parsed.targetUserRef, message);
    if (!targetMember) return { handled: true, result: respond('Member Not Found', 'Tag member yang mau di-reset daily-nya ya.', COLORS.WARNING) };
    if (targetMember.user?.bot) return { handled: true, result: respond('Blocked', 'Daily bot nggak bisa di-reset.', COLORS.WARNING) };
    const resetStreak = Boolean(parsed.resetStreak);
    const reason = String(parsed.reason || 'Moderator daily reset').slice(0, 300);
    const res = await resetUserDaily(guild.id, targetMember.id, { resetStreak });
    void logModAction(guild, {
      action: 'Daily Reset',
      moderator: `${message.author}`,
      target: `${targetMember.user.tag} (<@${targetMember.id}>)`,
      targetUser: targetMember.user,
      detail: resetStreak ? `Cooldown cleared & streak ${res.prevStreak}d → 0d` : `Cooldown cleared (streak ${res.prevStreak}d kept)`,
      reason,
      color: COLORS.BRAND,
    });
    return {
      handled: true,
      result: respond('Daily Reset', `**Member:** <@${targetMember.id}>\n**Cooldown:** Cleared\n**Streak:** ${resetStreak ? `\`${res.prevStreak}d\` → \`0d\`` : `\`${res.prevStreak}d\` preserved`}\n**Reason:** ${reason}`, COLORS.BRAND),
    };
  }

  if (action === 'xp_adjust') {
    const canXp =
      actor?.permissions?.has(PermissionFlagsBits.ModerateMembers) ||
      actor?.permissions?.has(PermissionFlagsBits.ManageGuild);
    if (!canXp) return { handled: true, result: respond('Permission Denied', 'Kamu butuh permission **Moderate Members** atau **Manage Server** buat atur XP.', COLORS.DANGER) };
    const targetMember = await resolveGuildMember(guild, parsed.targetUserId || parsed.targetUserRef, message);
    if (!targetMember) return { handled: true, result: respond('Member Not Found', 'Tag member yang mau diatur XP-nya ya.', COLORS.WARNING) };
    if (targetMember.user?.bot) return { handled: true, result: respond('Blocked', 'XP bot nggak bisa diubah.', COLORS.WARNING) };
    const mode = ['add', 'remove', 'set', 'reset'].includes(parsed.mode) ? parsed.mode : 'add';
    const amt = mode === 'reset' ? 0 : Math.floor(Number(parsed.amount) || 0);
    if (mode !== 'reset' && (mode === 'set' ? amt < 0 : amt < 1)) {
      return { handled: true, result: respond('Invalid Amount', 'Sebut jumlah XP yang valid ya.', COLORS.WARNING) };
    }
    const reason = String(parsed.reason || 'Moderator XP adjustment').slice(0, 300);
    const res =
      mode === 'add' ? await adjustUserXp(guild.id, targetMember.id, amt)
        : mode === 'remove' ? await adjustUserXp(guild.id, targetMember.id, -amt)
          : await setUserXp(guild.id, targetMember.id, mode === 'reset' ? 0 : amt);
    const { added: unlockedRoles, removed: removedRoles } = await syncMemberLevelRoles(
      guild,
      targetMember,
      res.level,
      {
        revokeAbove: mode !== 'add' || res.level < res.prevLevel,
        reason: `XP adjusted by ${message.author.tag}`,
      }
    );
    if (res.level > res.prevLevel) {
      await sendLevelUpAnnouncement({
        guild,
        user: targetMember.user,
        member: targetMember,
        level: res.level,
        fallbackChannel: message.channel,
        unlockedRoles,
      });
    }
    const actionLabel = mode === 'add' ? 'XP Add' : mode === 'remove' ? 'XP Remove' : mode === 'set' ? 'XP Set' : 'XP Reset';
    const color = mode === 'add' ? COLORS.SUCCESS : mode === 'remove' ? COLORS.WARNING : mode === 'reset' ? COLORS.DANGER : COLORS.BRAND;
    const sign = res.delta >= 0 ? `+${res.delta.toLocaleString()}` : res.delta.toLocaleString();
    const roleLine = [
      unlockedRoles.length > 0 ? `\n**Roles Unlocked:** ${unlockedRoles.join(', ')}` : '',
      removedRoles.length > 0 ? `\n**Roles Removed:** ${removedRoles.join(', ')}` : '',
    ].join('');
    const roleDetailParts = [];
    if (unlockedRoles.length > 0) roleDetailParts.push(`+${unlockedRoles.length} role`);
    if (removedRoles.length > 0) roleDetailParts.push(`-${removedRoles.length} role`);
    const roleDetail = roleDetailParts.length > 0 ? ` · ${roleDetailParts.join(', ')}` : '';
    void logModAction(guild, {
      action: actionLabel,
      moderator: `${message.author}`,
      target: `${targetMember.user.tag} (<@${targetMember.id}>)`,
      targetUser: targetMember.user,
      detail: `${res.prevXp.toLocaleString()} → ${res.xp.toLocaleString()} XP (Lv ${res.prevLevel} → ${res.level})${roleDetail}`,
      reason,
      color,
    });
    return {
      handled: true,
      result: respond(actionLabel, `**Member:** <@${targetMember.id}>\n**XP:** \`${res.prevXp.toLocaleString()}\` → \`${res.xp.toLocaleString()}\` (\`${sign}\`)\n**Level:** \`${res.prevLevel}\` → \`${res.level}\`${roleLine}\n**Reason:** ${reason}`, color),
    };
  }

  if (action === 'voice_move') {
    const deny = requirePerm(PermissionFlagsBits.MoveMembers, 'Move Members')
      || requireBotPerm(PermissionFlagsBits.MoveMembers, 'Move Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
    const destVc = resolveGuildChannel(guild, parsed.destChannelRef, voiceTypes, { message });
    if (!destVc) {
      const available = listVoiceChannelNames(guild, 6);
      const hint = available ? `\n**VC tersedia:** ${available}` : '';
      return { handled: true, result: respond('Voice Channel Not Found', `Channel voice tujuan \`${parsed.destChannelRef || ''}\` nggak ditemukan.${hint}`, COLORS.WARNING) };
    }

    if (parsed.moveAll) {
      const sourceVc = parsed.sourceChannelRef
        ? resolveGuildChannel(guild, parsed.sourceChannelRef, voiceTypes, { message })
        : actor.voice?.channel;
      if (!sourceVc) return { handled: true, result: respond('Source VC Missing', 'Sebut channel voice asal atau masuk ke VC dulu.', COLORS.WARNING) };
      const members = [...sourceVc.members.values()].filter((m) => m.voice?.channelId !== destVc.id);
      let moved = 0;
      for (const m of members) {
        const ok = await m.voice.setChannel(destVc, `Bulk move by ${message.author.tag}`).then(() => true).catch(() => false);
        if (ok) moved += 1;
      }
      return { handled: true, result: respond('Voice Bulk Move', `Dipindahin \`${moved}/${members.length}\` member dari <#${sourceVc.id}> ke <#${destVc.id}>.`) };
    }

    const { resolved, missing } = await resolveMemberList(guild, parsed, message);
    if (resolved.length === 0) {
      return { handled: true, result: respond('Member Not Found', `Member ${missing.length ? `\`${missing.join(', ')}\`` : 'target'} nggak ditemukan di server.`, COLORS.WARNING) };
    }

    const moved = [];
    const alreadyThere = [];
    const notInVc = [];
    const failed = [];
    for (const targetMember of resolved) {
      if (!targetMember.voice?.channelId) { notInVc.push(`<@${targetMember.id}>`); continue; }
      if (targetMember.voice.channelId === destVc.id) { alreadyThere.push(`<@${targetMember.id}>`); continue; }
      const oldChId = targetMember.voice.channelId;
      const ok = await targetMember.voice.setChannel(destVc, `Moved by ${message.author.tag}`).then(() => true).catch(() => false);
      if (ok) moved.push(`<@${targetMember.id}> (<#${oldChId}> → <#${destVc.id}>)`);
      else failed.push(`<@${targetMember.id}>`);
    }

    if (resolved.length === 1) {
      if (moved.length === 1) return { handled: true, result: respond('Member Moved', moved[0]) };
      if (alreadyThere.length === 1) return { handled: true, result: respond('Already In Channel', `${alreadyThere[0]} sudah ada di <#${destVc.id}>.`, COLORS.NEUTRAL) };
      if (notInVc.length === 1) return { handled: true, result: respond('Not In Voice', `Member ${notInVc[0]} lagi nggak di voice channel.`, COLORS.WARNING) };
      return { handled: true, result: respond('Move Failed', `Gagal pindahin ${failed[0]} ke <#${destVc.id}>.`, COLORS.DANGER) };
    }

    const lines = [];
    if (moved.length) lines.push(`**Moved (${moved.length}):** ${moved.join(', ')}`);
    if (alreadyThere.length) lines.push(`**Already there:** ${alreadyThere.join(', ')}`);
    if (notInVc.length) lines.push(`**Not in VC:** ${notInVc.join(', ')}`);
    if (failed.length) lines.push(`**Failed:** ${failed.join(', ')}`);
    if (missing.length) lines.push(`**Not found:** ${missing.map((x) => `\`${x}\``).join(', ')}`);
    return { handled: true, result: respond('Voice Move Result', lines.join('\n') || 'Tidak ada member yang dipindahkan.', moved.length ? COLORS.SUCCESS : COLORS.WARNING) };
  }

  if (action === 'voice_mute_all') {
    const deny = requirePerm(PermissionFlagsBits.MuteMembers, 'Mute Members')
      || requireBotPerm(PermissionFlagsBits.MuteMembers, 'Mute Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
    const targetVc = parsed.sourceChannelRef
      ? resolveGuildChannel(guild, parsed.sourceChannelRef, voiceTypes, { message })
      : actor.voice?.channel;
    if (!targetVc) return { handled: true, result: respond('Voice Channel Not Found', 'Masuk VC dulu atau sebut nama VC-nya ya.', COLORS.WARNING) };
    const count = [...targetVc.members.values()].filter((m) => !m.user?.bot && m.id !== actor.id).length;
    return {
      handled: true,
      result: queueConfirmation(message, {
        title: 'Confirm Voice Mute All',
        description: `Yakin mau **MUTE SEMUA** (\`${count}\` member non-bot) di <#${targetVc.id}>?`,
        confirmLabel: 'Confirm Mute All',
        payload: { action: 'voice_mute_all', channelId: targetVc.id, channelName: targetVc.name },
      }),
    };
  }

  if (action === 'voice_unmute_all') {
    const deny = requirePerm(PermissionFlagsBits.MuteMembers, 'Mute Members')
      || requireBotPerm(PermissionFlagsBits.MuteMembers, 'Mute Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
    const targetVc = parsed.sourceChannelRef
      ? resolveGuildChannel(guild, parsed.sourceChannelRef, voiceTypes, { message })
      : actor.voice?.channel;
    if (!targetVc) return { handled: true, result: respond('Voice Channel Not Found', 'Masuk VC dulu atau sebut nama VC-nya ya.', COLORS.WARNING) };
    const members = [...targetVc.members.values()].filter((m) => !m.user?.bot && m.id !== actor.id);
    let updated = 0;
    for (const m of members) {
      const ok = await m.voice.setMute(false, `Bulk unmute by ${message.author.tag}`).then(() => true).catch(() => false);
      if (ok) updated += 1;
    }
    void logModAction(guild, { action: 'Voice Unmute All', moderator: `${message.author}`, detail: `Unmuted \`${updated}\` member(s) in <#${targetVc.id}>`, color: COLORS.SUCCESS });
    return { handled: true, result: respond('Voice Unmute All', `Berhasil unmute \`${updated}\` member di <#${targetVc.id}>.`) };
  }

  if (['voice_kick', 'voice_mute', 'voice_unmute', 'voice_deafen', 'voice_undeafen'].includes(action)) {
    const permMap = {
      voice_kick: [PermissionFlagsBits.MoveMembers, 'Move Members'],
      voice_mute: [PermissionFlagsBits.MuteMembers, 'Mute Members'],
      voice_unmute: [PermissionFlagsBits.MuteMembers, 'Mute Members'],
      voice_deafen: [PermissionFlagsBits.DeafenMembers, 'Deafen Members'],
      voice_undeafen: [PermissionFlagsBits.DeafenMembers, 'Deafen Members'],
    };
    const [permBit, permLabel] = permMap[action];
    const deny = requirePerm(permBit, permLabel) || requireBotPerm(permBit, permLabel);
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const { resolved, missing } = await resolveMemberList(guild, parsed, message);
    if (resolved.length === 0) return { handled: true, result: respond('Target Missing', missing.length ? `Member \`${missing.join(', ')}\` nggak ditemukan.` : 'Tag member yang mau ditindak dulu ya.', COLORS.WARNING) };

    const okList = [];
    const blocked = [];
    for (const targetMember of resolved) {
      if (['voice_kick', 'voice_mute', 'voice_deafen'].includes(action)) {
        if (!checkModHierarchy(actor, targetMember.id, targetMember, guild).ok) { blocked.push(`<@${targetMember.id}>`); continue; }
      }
      if (action === 'voice_kick') {
        if (!targetMember.voice?.channelId) { blocked.push(`<@${targetMember.id}> (not in VC)`); continue; }
        await targetMember.voice.setChannel(null, parsed.reason || `Voice kick by ${message.author.tag}`);
      } else if (action === 'voice_mute' || action === 'voice_unmute') {
        if (!targetMember.voice?.channelId) { blocked.push(`<@${targetMember.id}> (not in VC)`); continue; }
        await targetMember.voice.setMute(action === 'voice_mute', parsed.reason || `By ${message.author.tag}`);
      } else {
        if (!targetMember.voice?.channelId) { blocked.push(`<@${targetMember.id}> (not in VC)`); continue; }
        await targetMember.voice.setDeaf(action === 'voice_deafen', parsed.reason || `By ${message.author.tag}`);
      }
      okList.push(`<@${targetMember.id}>`);
    }
    const labelMap = {
      voice_kick: 'Voice Disconnected',
      voice_mute: 'Voice Muted',
      voice_unmute: 'Voice Unmuted',
      voice_deafen: 'Voice Deafened',
      voice_undeafen: 'Voice Undeafened',
    };
    const lines = [];
    if (okList.length) lines.push(`**Done:** ${okList.join(', ')}`);
    if (blocked.length) lines.push(`**Skipped/Blocked:** ${blocked.join(', ')}`);
    if (missing.length) lines.push(`**Not found:** ${missing.map((x) => `\`${x}\``).join(', ')}`);
    return { handled: true, result: respond(labelMap[action], lines.join('\n'), okList.length ? COLORS.SUCCESS : COLORS.WARNING) };
  }

  if (action === 'purge') {
    const deny = requirePerm(PermissionFlagsBits.ManageMessages, 'Manage Messages')
      || requireBotPerm(PermissionFlagsBits.ManageMessages, 'Manage Messages');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    const amount = Math.min(100, Math.max(1, Math.floor(Number(parsed.amount) || 0)));
    if (!channel?.bulkDelete || !amount) return { handled: true, result: respond('Purge Failed', 'Jumlah pesan atau channel nggak valid.', COLORS.WARNING) };
    let deletedCount = 0;
    if (parsed.targetUserId) {
      const batch = await channel.messages.fetch({ limit: Math.min(100, amount * 2) }).catch(() => null);
      const targets = batch ? [...batch.values()].filter((m) => m.author.id === parsed.targetUserId).slice(0, amount) : [];
      const res = targets.length > 0 ? await channel.bulkDelete(targets, true).catch(() => null) : null;
      deletedCount = res?.size || 0;
    } else {
      const res = await channel.bulkDelete(amount, true).catch(() => null);
      deletedCount = res?.size || 0;
    }
    void logModAction(guild, { action: 'Purge', moderator: `${message.author}`, detail: `Deleted \`${deletedCount}\` message(s) in <#${channel.id}>`, color: COLORS.WARNING });
    return { handled: true, result: respond('Messages Purged', `Hapus \`${deletedCount}\` pesan di <#${channel.id}>.`) };
  }

  if (action === 'slowmode') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels')
      || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const ch = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    const sec = Math.min(21600, Math.max(0, Math.floor(Number(parsed.seconds) || 0)));
    if (!ch?.setRateLimitPerUser) return { handled: true, result: respond('Slowmode Failed', 'Channel nggak mendukung slowmode.', COLORS.WARNING) };
    await ch.setRateLimitPerUser(sec, `By ${message.author.tag}`);
    return { handled: true, result: respond('Slowmode Updated', `Slowmode <#${ch.id}> diset ke \`${sec}s\`.`) };
  }

  if (action === 'lock' || action === 'unlock') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels')
      || requireBotPerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const ch = await resolveTargetTextChannel(guild, parsed.channelId, message.channel, message);
    if (!ch?.permissionOverwrites) return { handled: true, result: respond('Channel Error', 'Channel nggak ditemukan.', COLORS.WARNING) };
    const locked = action === 'lock';
    await ch.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: locked ? false : null }, { reason: parsed.reason || `By ${message.author.tag}` });
    void logModAction(guild, { action: locked ? 'Channel Lock' : 'Channel Unlock', moderator: `${message.author}`, detail: `<#${ch.id}>`, reason: parsed.reason || null, color: locked ? COLORS.DANGER : COLORS.SUCCESS });
    return { handled: true, result: respond(locked ? 'Channel Locked' : 'Channel Unlocked', `<#${ch.id}> berhasil ${locked ? 'dikunci' : 'dibuka'}.`) };
  }

  if (action === 'unban') {
    const deny = requirePerm(PermissionFlagsBits.BanMembers, 'Ban Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const userId = String(parsed.userId || '').trim();
    if (!/^\d{17,20}$/.test(userId)) return { handled: true, result: respond('Invalid ID', 'User ID tidak valid.', COLORS.WARNING) };
    await guild.members.unban(userId, parsed.reason || `Unbanned by ${message.author.tag}`);
    void logModAction(guild, { action: 'Unban', moderator: `${message.author}`, target: `\`${userId}\``, reason: parsed.reason || null, color: COLORS.SUCCESS });
    return { handled: true, result: respond('User Unbanned', `User \`${userId}\` berhasil di-unban.`) };
  }

  const modSingle = new Set(['warn_list', 'warn_clear', 'timeout', 'untimeout', 'warn', 'kick', 'softban', 'tempban', 'ban', 'nick']);
  if (!modSingle.has(action)) return { handled: false };

  const targetRef = parsed.targetUserId || parsed.targetUserRef;
  if (!targetRef) return { handled: true, result: respond('Target Missing', 'Tag member yang mau ditindak dulu ya.', COLORS.WARNING) };
  const targetMember = await resolveGuildMember(guild, targetRef, message);
  if (!targetMember) return { handled: true, result: respond('Member Not Found', `Member \`${targetRef}\` nggak ditemukan di server.`, COLORS.WARNING) };
  const targetId = targetMember.id;

  if (action !== 'warn_list' && action !== 'nick') {
    const hierarchy = checkModHierarchy(actor, targetId, targetMember, guild);
    if (!hierarchy.ok) return { handled: true, result: respond('Action Blocked', hierarchy.reason, COLORS.DANGER) };
  }

  if (action === 'warn_list') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const list = await getWarnings(guild.id, targetId, 10);
    const body = list.length > 0 ? list.map((w, i) => `\`${i + 1}.\` ${w.reason}`).join('\n') : 'Tidak ada warning aktif.';
    return { handled: true, result: respond(`Warnings — ${targetMember.user.username}`, body, COLORS.WARNING) };
  }
  if (action === 'warn_clear') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const removed = await clearWarnings(guild.id, targetId);
    return { handled: true, result: respond('Warnings Cleared', `Hapus \`${removed}\` warning milik <@${targetId}>.`) };
  }
  if (action === 'timeout') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    if (!targetMember.moderatable) return { handled: true, result: respond('Failed', 'Bot nggak bisa timeout member ini.', COLORS.DANGER) };
    const mins = Math.min(40320, Math.max(1, Math.floor(Number(parsed.durationMinutes) || 10)));
    await targetMember.timeout(mins * 60_000, parsed.reason || `By ${message.author.tag}`);
    void logModAction(guild, { action: 'Timeout', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, duration: formatMinutesLabel(mins), reason: parsed.reason || null, color: COLORS.WARNING });
    return { handled: true, result: respond('Member Timed Out', `<@${targetId}> di-timeout selama \`${formatMinutesLabel(mins)}\`.`) };
  }
  if (action === 'untimeout') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    await targetMember.timeout(null, parsed.reason || `By ${message.author.tag}`);
    void logModAction(guild, { action: 'Untimeout', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, reason: parsed.reason || null, color: COLORS.SUCCESS });
    return { handled: true, result: respond('Timeout Removed', `Timeout untuk <@${targetId}> dicabut.`) };
  }
  if (action === 'warn') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const reason = String(parsed.reason || 'Issued via staff command').slice(0, 300);
    await addWarning(guild.id, targetId, message.author.id, reason);
    void logModAction(guild, { action: 'Warn', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, reason, color: COLORS.WARNING });
    return { handled: true, result: respond('Member Warned', `Warning diberikan ke <@${targetId}>.\n**Reason:** ${reason}`) };
  }
  if (action === 'kick') {
    const deny = requirePerm(PermissionFlagsBits.KickMembers, 'Kick Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    if (!targetMember.kickable) return { handled: true, result: respond('Failed', 'Bot nggak bisa kick member ini.', COLORS.DANGER) };
    await targetMember.kick(parsed.reason || `By ${message.author.tag}`);
    void logModAction(guild, { action: 'Kick', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, reason: parsed.reason || null, color: COLORS.WARNING });
    return { handled: true, result: respond('Member Kicked', `<@${targetId}> berhasil di-kick dari server.`) };
  }
  if (action === 'softban') {
    const deny = requirePerm(PermissionFlagsBits.BanMembers, 'Ban Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    if (!targetMember.bannable) return { handled: true, result: respond('Failed', 'Bot nggak bisa softban member ini.', COLORS.DANGER) };
    await targetMember.ban({ reason: parsed.reason || `Softban by ${message.author.tag}`, deleteMessageSeconds: 86400 });
    await guild.members.unban(targetId, 'Softban auto-unban').catch(() => {});
    void logModAction(guild, { action: 'Softban', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, reason: parsed.reason || null, color: COLORS.WARNING });
    return { handled: true, result: respond('Member Softbanned', `<@${targetId}> di-softban (pesan 24 jam dihapus).`) };
  }
  if (action === 'tempban') {
    const deny = requirePerm(PermissionFlagsBits.BanMembers, 'Ban Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    if (!targetMember.bannable) return { handled: true, result: respond('Failed', 'Bot nggak bisa tempban member ini.', COLORS.DANGER) };
    const mins = Math.min(43200, Math.max(5, Math.floor(Number(parsed.durationMinutes) || 1440)));
    const unbanAt = new Date(Date.now() + mins * 60_000);
    await targetMember.ban({ reason: parsed.reason || `Tempban (${formatMinutesLabel(mins)}) by ${message.author.tag}` });
    await createTempBan({ guildId: guild.id, userId: targetId, moderatorId: message.author.id, reason: parsed.reason || null, unbanAt });
    void logModAction(guild, { action: 'Tempban', moderator: `${message.author}`, target: `${targetMember.user.tag} (<@${targetId}>)`, targetUser: targetMember.user, duration: formatMinutesLabel(mins), reason: parsed.reason || null, color: COLORS.DANGER });
    return { handled: true, result: respond('Member Tempbanned', `<@${targetId}> di-tempban selama \`${formatMinutesLabel(mins)}\` (auto-unban <t:${Math.floor(unbanAt.getTime() / 1000)}:R>).`) };
  }
  if (action === 'ban') {
    const deny = requirePerm(PermissionFlagsBits.BanMembers, 'Ban Members');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    if (!targetMember.bannable) return { handled: true, result: respond('Failed', 'Bot nggak bisa ban member ini.', COLORS.DANGER) };
    return {
      handled: true,
      result: queueConfirmation(message, {
        title: 'Confirm Permanent Ban',
        description: `Yakin mau **BAN** <@${targetId}> (\`${targetMember.user.tag}\`)?\n**Reason:** ${parsed.reason || 'No reason provided'}`,
        confirmLabel: 'Confirm Ban',
        payload: { action: 'ban', targetId, targetTag: targetMember.user.tag, reason: parsed.reason || `By ${message.author.tag}` },
      }),
    };
  }
  if (action === 'nick') {
    const deny = requirePerm(PermissionFlagsBits.ManageNicknames, 'Manage Nicknames');
    if (deny) return { handled: true, result: respond('Permission Denied', deny, COLORS.DANGER) };
    const nick = String(parsed.nickname || '').trim().slice(0, 32);
    await targetMember.setNickname(nick, `By ${message.author.tag}`);
    return { handled: true, result: respond('Nickname Updated', `Nickname <@${targetId}> diubah jadi \`${nick}\`.`) };
  }

  return { handled: false };
}

module.exports = {
  executeModerationAction,
};
