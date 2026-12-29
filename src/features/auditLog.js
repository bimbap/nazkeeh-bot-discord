'use strict';

const { AuditLogEvent, ChannelType, PermissionFlagsBits } = require('discord.js');
const { createModCase } = require('../db/repository');
const { extractEmbeds, extractV2Text } = require('./messageCache');
const { getCachedGuildSettings } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const LOG_CATEGORIES = ['message', 'mod', 'member', 'voice', 'server'];
const LOG_CATEGORY_LABELS = {
  message: 'Messages',
  mod: 'Moderation',
  member: 'Members',
  voice: 'Voice',
  server: 'Server',
};

const CATEGORY_CHANNEL_KEY = {
  message: 'log_message_channel_id',
  mod: 'log_mod_channel_id',
  member: 'log_member_channel_id',
  voice: 'log_voice_channel_id',
  server: 'log_server_channel_id',
};

const recentModTargets = new Map();
const seenAuditCounts = new Map();
const internalBotDeletes = new Map();
const DEDUP_WINDOW_MS = 10_000;
const INTERNAL_DELETE_TTL_MS = 15_000;
const NEW_ACCOUNT_WARN_MS = 7 * 24 * 3600_000;
const COUNT_BATCHED_AUDIT_TYPES = new Set([
  AuditLogEvent.MessageDelete,
  AuditLogEvent.MemberMove,
  AuditLogEvent.MemberDisconnect,
]);

function markInternalBotDelete(messageId) {
  if (!messageId) return;
  const now = Date.now();
  internalBotDeletes.set(String(messageId), now + INTERNAL_DELETE_TTL_MS);
  if (internalBotDeletes.size > 1000) {
    for (const [id, exp] of internalBotDeletes.entries()) {
      if (exp <= now) internalBotDeletes.delete(id);
    }
  }
}

function consumeInternalBotDelete(messageId) {
  if (!messageId) return false;
  const key = String(messageId);
  const exp = internalBotDeletes.get(key);
  if (!exp) return false;
  internalBotDeletes.delete(key);
  return exp > Date.now();
}

function markRecentModAction(guildId, targetId, action = 'any') {
  if (!guildId || !targetId) return;
  const now = Date.now();
  recentModTargets.set(`${guildId}:${targetId}:${String(action).toLowerCase()}`, now + DEDUP_WINDOW_MS);
  if (recentModTargets.size > 1000) {
    for (const [key, exp] of recentModTargets.entries()) {
      if (exp <= now) recentModTargets.delete(key);
    }
  }
}

function wasRecentlyLoggedByMod(guildId, targetId, action = 'any') {
  const key = `${guildId}:${targetId}:${String(action).toLowerCase()}`;
  const exp = recentModTargets.get(key);
  if (!exp) return false;
  if (exp <= Date.now()) {
    recentModTargets.delete(key);
    return false;
  }
  return true;
}

function getAllConfiguredLogChannelIds(settings) {
  if (!settings) return new Set();
  const ids = [
    settings.audit_log_channel_id,
    settings.log_message_channel_id,
    settings.log_mod_channel_id,
    settings.log_member_channel_id,
    settings.log_voice_channel_id,
    settings.log_server_channel_id,
  ].filter(Boolean);
  return new Set(ids.map(String));
}

function isLogChannelOrIgnored(settings, sourceChannelId) {
  if (!settings || !sourceChannelId) return false;
  const cid = String(sourceChannelId);
  if (getAllConfiguredLogChannelIds(settings).has(cid)) return true;
  const ignored = Array.isArray(settings.log_ignored_channels)
    ? settings.log_ignored_channels.map(String)
    : [];
  return ignored.includes(cid);
}

function resolveLogChannelId(settings, category) {
  if (!settings) return null;
  const disabled = Array.isArray(settings.log_disabled_categories)
    ? settings.log_disabled_categories.map(String)
    : [];
  if (disabled.includes(category)) return null;
  const key = CATEGORY_CHANNEL_KEY[category];
  return (key && settings[key]) || settings.audit_log_channel_id || null;
}

async function resolveLogChannel(guild, category, sourceChannelId = null) {
  if (!guild) return null;
  const settings = await getCachedGuildSettings(guild.id).catch(() => null);
  if (!settings) return null;
  if (sourceChannelId && isLogChannelOrIgnored(settings, sourceChannelId)) return null;
  const channelId = resolveLogChannelId(settings, category);
  if (!channelId) return null;
  const channel = guild.channels.cache.get(channelId);
  if (!channel || !channel.isTextBased()) return null;
  return channel;
}

async function sendLogPayload(channel, container) {
  if (!channel) return;
  await channel
    .send({
      ...v2Payload({ container }),
      allowedMentions: { parse: [] },
    })
    .catch(() => {});
}

async function fetchRecentAuditEntry(guild, type, targetId = null, maxAgeMs = 8_000) {
  return fetchFreshAuditEntry(guild, type, { targetId, maxAgeMs });
}

async function fetchFreshAuditEntry(guild, type, { targetId = null, expectedChannelId = null, maxAgeMs = 12_000 } = {}) {
  try {
    if (!guild?.members?.me?.permissions?.has(PermissionFlagsBits.ViewAuditLog)) return null;
    const logs = await guild.fetchAuditLogs({ type, limit: 6 });
    const now = Date.now();
    const isCountBatched = COUNT_BATCHED_AUDIT_TYPES.has(type);
    const BATCH_WINDOW_MS = 15 * 60_000;

    let match = null;
    for (const entry of logs.entries.values()) {
      if (targetId && entry.targetId !== targetId && entry.target?.id !== targetId) continue;
      if (expectedChannelId && entry.extra?.channel?.id && entry.extra.channel.id !== expectedChannelId) continue;
      if (isCountBatched) {
        const key = `${guild.id}:${type}:${entry.id}`;
        const count = Number(entry.extra?.count || 1);
        const prev = seenAuditCounts.get(key);
        const ok = prev !== undefined
          ? count > prev && now - entry.createdTimestamp <= BATCH_WINDOW_MS
          : now - entry.createdTimestamp <= maxAgeMs;
        if (ok) {
          match = entry;
          break;
        }
      } else if (now - entry.createdTimestamp <= maxAgeMs) {
        match = entry;
        break;
      }
    }

    if (isCountBatched) {
      for (const entry of logs.entries.values()) {
        const k = `${guild.id}:${type}:${entry.id}`;
        const c = Number(entry.extra?.count || 1);
        if (!seenAuditCounts.has(k) || (match && entry.id === match.id)) {
          seenAuditCounts.set(k, c);
        }
      }
      while (seenAuditCounts.size > 1000) {
        const firstKey = seenAuditCounts.keys().next().value;
        seenAuditCounts.delete(firstKey);
      }
    }
    return match;
  } catch {
    return null;
  }
}

function waitMs(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

async function fetchMessageDeleteAuditWithRetry(guild, { targetId = null, channelId = null } = {}) {
  await waitMs(650);
  const first = await fetchFreshAuditEntry(guild, AuditLogEvent.MessageDelete, {
    targetId,
    expectedChannelId: channelId,
    maxAgeMs: 12_000,
  });
  if (first) return first;
  await waitMs(850);
  return fetchFreshAuditEntry(guild, AuditLogEvent.MessageDelete, {
    targetId,
    expectedChannelId: channelId,
    maxAgeMs: 12_000,
  });
}

function fmtRelative(tsMs) {
  if (!tsMs) return 'Unknown';
  return `<t:${Math.floor(tsMs / 1000)}:R>`;
}

function logFooter(label, tsMs = Date.now()) {
  return `${label} · <t:${Math.floor(tsMs / 1000)}:f>`;
}

function fmtUserLine(user) {
  if (!user) return 'Unknown';
  const handle = user.tag && user.tag !== `${user.username}#0` ? user.tag : `@${user.username}`;
  return `${handle} (<@${user.id}>)`;
}

function fmtChannelLine(channel) {
  if (!channel) return 'Unknown';
  return `<#${channel.id}> (\`${channel.name}\`)`;
}

function fmtUserCount(channel) {
  if (!channel?.members) return '—';
  const count = channel.members.size;
  const limit = channel.userLimit > 0 ? channel.userLimit : '∞';
  return `\`${count}/${limit}\``;
}

function fmtChannelTypeName(type) {
  const map = {
    [ChannelType.GuildText]: 'Text',
    [ChannelType.GuildVoice]: 'Voice',
    [ChannelType.GuildCategory]: 'Category',
    [ChannelType.GuildAnnouncement]: 'Announcement',
    [ChannelType.GuildStageVoice]: 'Stage',
    [ChannelType.GuildForum]: 'Forum',
  };
  return map[type] || `Type ${type}`;
}

async function safeCreateCase(guild, { action, moderatorId, targetId, reason, duration }) {
  try {
    const row = await createModCase(guild.id, { action, moderatorId, targetId, reason, duration });
    return row?.case_number || null;
  } catch {
    return null;
  }
}

async function logModAction(
  guild,
  { action, moderator, target, targetUser = null, detail, reason, duration = null, color = COLORS.NEUTRAL } = {}
) {
  if (!guild) return;
  try {
    const logChannel = await resolveLogChannel(guild, 'mod');
    if (!logChannel) return;

    const actLower = String(action || '').toLowerCase();
    const targetId = targetUser?.id || (String(target || '').match(/\d{17,20}/)?.[0] || null);
    const modId = String(moderator || '').match(/\d{17,20}/)?.[0] || null;
    if (targetId && actLower.includes('ban') && !actLower.includes('unban')) {
      markRecentModAction(guild.id, targetId, 'ban');
    } else if (targetId && actLower.includes('unban')) {
      markRecentModAction(guild.id, targetId, 'unban');
    } else if (targetId && actLower.includes('kick')) {
      markRecentModAction(guild.id, targetId, 'kick');
    } else if (targetId && (actLower.includes('timeout') || actLower === 'mute' || actLower === 'unmute')) {
      markRecentModAction(guild.id, targetId, 'timeout');
    }

    const caseNo = await safeCreateCase(guild, {
      action,
      moderatorId: modId,
      targetId,
      reason: reason || null,
      duration: duration || null,
    });

    const quoteLines = [];
    if (target) quoteLines.push(`> **User:** ${target}`);
    if (detail) quoteLines.push(`> **Detail:** ${detail}`);
    if (reason) quoteLines.push(`> **Reason:** ${String(reason).slice(0, 500)}`);
    if (duration) quoteLines.push(`> **Duration:** ${duration}`);

    const header = caseNo ? `## ${action} \`#${caseNo}\`` : `## Mod · ${action}`;
    const footerParts = [];
    if (moderator) footerParts.push(String(moderator).replace(/<@!?(\d+)>/g, 'Mod $1'));
    footerParts.push('Moderation Log');

    const container = buildContainer({
      color,
      header,
      thumbnailUrl: targetUser?.displayAvatarURL?.({ size: 256 }),
      sections: quoteLines.length > 0 ? [quoteLines.join('\n')] : [],
      footer: logFooter(footerParts.join(' · ')),
    });

    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:modAction]', error.message);
  }
}

async function logHoneypotTrigger(guild, { member, channel, action }) {
  if (!guild || !member) return;
  try {
    const logChannel = await resolveLogChannel(guild, 'mod');
    if (!logChannel) return;

    const pastAction = action === 'ban' ? 'banned' : action === 'kick' ? 'kicked' : 'timed out (24h)';
    const createdTs = fmtRelative(member.user?.createdTimestamp);
    const joinedTs = fmtRelative(member.joinedTimestamp);
    const caseNo = await safeCreateCase(guild, {
      action: `Honeypot ${action}`,
      moderatorId: guild.client?.user?.id || null,
      targetId: member.id,
      reason: `Triggered honeypot in #${channel?.name || 'unknown'}`,
      duration: action === 'timeout' ? '24h' : action === 'ban' ? 'Permanent' : null,
    });

    const container = buildContainer({
      color: COLORS.GOLD,
      header: `## 🍯 Honeypot Triggered${caseNo ? ` \`#${caseNo}\`` : ''}`,
      thumbnailUrl: member.user?.displayAvatarURL?.({ size: 256 }),
      sections: [
        `<@${member.id}> was **${pastAction}** for triggering the honeypot in ${channel || 'unknown channel'}.`,
        `> **User ID:** \`${member.id}\`\n> **Created:** ${createdTs}\n> **Joined:** ${joinedTs}`,
      ],
      footer: logFooter('Honeypot Guard · Moderation Log'),
    });

    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:honeypot]', error.message);
  }
}

async function logMessageEdit(oldMessage, newMessage, oldSnap = null) {
  if (!newMessage?.guild || newMessage.author?.bot) return;
  try {
    const logChannel = await resolveLogChannel(newMessage.guild, 'message', newMessage.channel?.id);
    if (!logChannel) return;

    const rawBefore = oldMessage?.content || oldSnap?.content || null;
    const rawAfter = newMessage.content || '';
    if (rawBefore !== null && rawBefore === rawAfter) return;

    const before = rawBefore ? rawBefore.slice(0, 900) : '*Not cached (sent before bot tracking).*';
    const after = rawAfter ? rawAfter.slice(0, 900) : '*Empty.*';
    const author = newMessage.author || null;
    const authorId = author?.id || oldSnap?.authorId || null;
    const authorLine = author ? fmtUserLine(author) : (authorId ? `${oldSnap?.authorTag || 'Unknown'} (<@${authorId}>)` : 'Unknown');
    const avatarUrl = author?.displayAvatarURL?.({ size: 256 }) || oldSnap?.authorAvatar || undefined;

    const meta = [
      `> **Channel:** ${fmtChannelLine(newMessage.channel)}`,
      `> **Message ID:** [\`${newMessage.id}\`](${newMessage.url})`,
      `> **Author:** ${authorLine}`,
      `> **Created:** ${fmtRelative(newMessage.createdTimestamp || oldSnap?.createdTimestamp)}`,
    ].join('\n');

    const idBlock = `\`\`\`ini\nUser    = ${authorId || 'unknown'}\nMessage = ${newMessage.id}\nChannel = ${newMessage.channel?.id || 'unknown'}\n\`\`\``;

    const container = buildContainer({
      color: COLORS.WARNING,
      header: '## Message Edited',
      thumbnailUrl: avatarUrl,
      sections: [meta, `**Before**\n${before}`, `**After**\n${after}`, idBlock],
      footer: logFooter('Message Log'),
    });

    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:messageEdit]', error.message);
  }
}

async function logMessageDelete(message, snap = null) {
  if (!message?.guild) return;
  if (consumeInternalBotDelete(message.id)) return;
  try {
    const logChannel = await resolveLogChannel(message.guild, 'message', message.channel?.id);
    if (!logChannel) return;

    // Suppress noisy orphan partial deletes when there is no cache snapshot or fresh audit entry,
    // and compute preAudit early so we can hydrate author from preAudit.target when available.
    let preAudit = null;
    if (message.partial && !snap && !message.author && !message.content) {
      preAudit = await fetchMessageDeleteAuditWithRetry(message.guild, { channelId: message.channel?.id });
      if (!preAudit) return;
    }

    const auditTarget = preAudit?.target || null;
    const isBotAuthor = Boolean(message.author?.bot || snap?.isBot || auditTarget?.bot);
    const authorId = message.author?.id || snap?.authorId || auditTarget?.id || null;
    const authorTag = message.author
      ? (message.author.tag && message.author.tag !== `${message.author.username}#0` ? message.author.tag : `@${message.author.username}`)
      : (snap?.authorTag && snap.authorTag !== 'Unknown'
        ? `@${snap.authorTag.replace(/^@/, '')}`
        : (auditTarget?.username ? `@${auditTarget.username}` : null));
    const botBadge = isBotAuthor ? ' `[BOT]`' : '';
    const authorLine = authorId
      ? `${authorTag || 'User'} (<@${authorId}>)${botBadge}`
      : 'Unknown';
    const avatarUrl = message.author?.displayAvatarURL?.({ size: 256 })
      || snap?.authorAvatar
      || auditTarget?.displayAvatarURL?.({ size: 256 })
      || undefined;
    const createdTs = message.createdTimestamp || snap?.createdTimestamp || null;

    const audit = preAudit || await fetchMessageDeleteAuditWithRetry(message.guild, {
      targetId: authorId || null,
      channelId: message.channel?.id,
    });
    let deletedBy;
    if (audit?.executor && audit.executor.id !== authorId) {
      deletedBy = fmtUserLine(audit.executor);
    } else if (audit?.executor && audit.executor.id === authorId) {
      deletedBy = `${fmtUserLine(audit.executor)} *(self-deleted)*`;
    } else if (isBotAuthor) {
      deletedBy = 'Self-deleted by bot *(or no audit entry)*';
    } else if (authorId) {
      deletedBy = `${authorLine} *(self-deleted / no audit entry)*`;
    } else {
      deletedBy = 'Unknown *(no audit entry)*';
    }

    const metaLines = [
      `> **Channel:** ${fmtChannelLine(message.channel)}`,
      `> **Message ID:** \`${message.id}\``,
      `> **Author:** ${authorLine}`,
      `> **Created:** ${fmtRelative(createdTs)}`,
      `> **Deleted by:** ${deletedBy}`,
    ];

    const sections = [metaLines.join('\n')];
    const liveAttachments = message.attachments ? [...message.attachments.values()].map((a) => ({
      name: a.name || 'attachment',
      url: a.url || '',
      contentType: a.contentType || null,
    })) : [];
    const attachments = liveAttachments.length > 0 ? liveAttachments : (Array.isArray(snap?.attachments) ? snap.attachments : []);
    const liveEmbeds = extractEmbeds(message);
    const embeds = liveEmbeds.length > 0 ? liveEmbeds : (Array.isArray(snap?.embeds) ? snap.embeds : []);
    const v2Text = extractV2Text(message) || snap?.v2Text || '';
    const stickers = message.stickers?.size ? [...message.stickers.values()].map((s) => `\`${s.name}\``) : [];
    const rawContent = message.content || snap?.content || '';
    if (rawContent) {
      sections.push(`**Message**\n${rawContent.slice(0, 1000)}`);
    } else if (v2Text) {
      sections.push(`**Message (Card)**\n${v2Text.slice(0, 1000)}`);
    } else {
      sections.push(
        `**Message**\n${attachments.length > 0 || embeds.length > 0 || stickers.length > 0
          ? '*Attachment / Embed only*'
          : '*No text content or uncached message.*'}`
      );
    }

    let mediaUrl;
    if (embeds.length > 0) {
      const embLines = embeds.slice(0, 3).map((e, idx) => {
        const parts = [];
        const header = e.title ? `**${e.title}**` : (e.author ? `**${e.author}**` : `Embed ${idx + 1}`);
        const authorPrefix = e.author && e.title ? `[${e.author}] ` : '';
        parts.push(`• ${authorPrefix}${header}`);
        if (e.description) {
          parts.push(`  ${String(e.description).replace(/\s+/g, ' ').slice(0, 220)}`);
        }
        if (Array.isArray(e.fields) && e.fields.length > 0) {
          const fld = e.fields
            .slice(0, 4)
            .map((f) => `${f.name ? `\`${f.name}\`: ` : ''}${String(f.value || '').replace(/\s+/g, ' ').slice(0, 80)}`)
            .join(' · ');
          if (fld) parts.push(`  ${fld}`);
        }
        if (e.footer) {
          parts.push(`  _${String(e.footer).replace(/\s+/g, ' ').slice(0, 80)}_`);
        }
        return parts.join('\n');
      });
      sections.push(`**Embeds (${embeds.length})**\n${embLines.join('\n').slice(0, 1500)}`);
      const firstEmbedImg = embeds.find((e) => e.image);
      if (firstEmbedImg) mediaUrl = firstEmbedImg.image;
    }

    if (attachments.length > 0) {
      const attLines = attachments
        .slice(0, 5)
        .map((a) => (a.url ? `• [${a.name || 'attachment'}](${a.url})` : `• \`${a.name || 'attachment'}\``));
      sections.push(`**Attachments (${attachments.length})**\n${attLines.join('\n')}`);
      const firstImg = attachments.find((a) => a.url && String(a.contentType || '').startsWith('image/'));
      if (firstImg) mediaUrl = firstImg.url;
    }
    if (stickers.length > 0) {
      sections.push(`**Stickers:** ${stickers.join(', ')}`);
    }

    sections.push(`\`\`\`ini\nUser    = ${authorId || 'unknown'}\nMessage = ${message.id}\nChannel = ${message.channel?.id || 'unknown'}\n\`\`\``);

    const container = buildContainer({
      color: COLORS.DANGER,
      header: '## Message Deleted',
      thumbnailUrl: avatarUrl,
      mediaUrl,
      sections,
      footer: logFooter('Message Log'),
    });

    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:messageDelete]', error.message);
  }
}

async function logMessageBulkDelete(messages, channel, hydratedMap = null) {
  const guild = channel?.guild;
  if (!guild || !messages) return;
  try {
    const logChannel = await resolveLogChannel(guild, 'message', channel.id);
    if (!logChannel) return;

    const audit = await fetchRecentAuditEntry(guild, AuditLogEvent.MessageBulkDelete, null, 6_000);
    const list = [...messages.values()]
      .sort((a, b) => (a.createdTimestamp || 0) - (b.createdTimestamp || 0));
    const snippets = list
      .map((m) => {
        const snap = hydratedMap?.get(String(m.id)) || null;
        let text = m.content || snap?.content || '';
        if (!text) {
          const v2 = extractV2Text(m) || snap?.v2Text || '';
          if (v2) text = `[Card] ${v2}`;
        }
        if (!text) {
          const emb = extractEmbeds(m)[0] || snap?.embeds?.[0] || null;
          if (emb) text = `[Embed] ${emb.title || emb.author || emb.description || 'Embed'}`;
        }
        const author = m.author?.username || snap?.authorTag || 'Unknown';
        return text ? `• **${author}:** ${String(text).replace(/\s+/g, ' ').slice(0, 80)}` : null;
      })
      .filter(Boolean)
      .slice(-8);

    const metaLines = [
      `> **Channel:** ${fmtChannelLine(channel)}`,
      `> **Messages:** \`${list.length}\``,
    ];
    if (audit?.executor) metaLines.push(`> **Cleared by:** ${fmtUserLine(audit.executor)}`);

    const sections = [metaLines.join('\n')];
    if (snippets.length > 0) {
      sections.push(`**Recent Cached Content**\n${snippets.join('\n').slice(0, 1200)}`);
    }

    const container = buildContainer({
      color: COLORS.DANGER,
      header: '## Bulk Messages Deleted',
      sections,
      footer: logFooter('Message Log'),
    });

    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:bulkDelete]', error.message);
  }
}

async function logMemberJoin(member) {
  if (!member?.guild) return;
  try {
    const logChannel = await resolveLogChannel(member.guild, 'member');
    if (!logChannel) return;

    const ageMs = Date.now() - (member.user?.createdTimestamp || Date.now());
    const newFlag = ageMs < NEW_ACCOUNT_WARN_MS ? ' ⚠️ *(New account <7d)*' : '';

    const container = buildContainer({
      color: COLORS.SUCCESS,
      header: '## User Joined',
      thumbnailUrl: member.user?.displayAvatarURL({ size: 256 }),
      sections: [
        [
          `> **User:** ${fmtUserLine(member.user)}`,
          `> **ID:** \`${member.id}\``,
          `> **Created:** ${fmtRelative(member.user?.createdTimestamp)}${newFlag}`,
          `> **Members:** \`${member.guild.memberCount}\``,
        ].join('\n'),
      ],
      footer: logFooter('Member Log'),
    });

    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:memberJoin]', error.message);
  }
}

async function logMemberLeave(member) {
  if (!member?.guild) return;
  try {
    const logChannel = await resolveLogChannel(member.guild, 'member');
    if (!logChannel) return;

    const roleMentions = member.roles?.cache
      ? [...member.roles.cache.values()]
          .filter((r) => r.id !== member.guild.id && !r.managed)
          .slice(0, 20)
          .map((r) => `<@&${r.id}>`)
      : [];
    const rolesLine = roleMentions.length > 0 ? roleMentions.join(' ') : '*None*';

    const kickAudit = wasRecentlyLoggedByMod(member.guild.id, member.id, 'kick')
      ? null
      : await fetchRecentAuditEntry(member.guild, AuditLogEvent.MemberKick, member.id, 6_000);

    const meta = [
      `> **User:** ${fmtUserLine(member.user)}`,
      `> **ID:** \`${member.id}\``,
      `> **Joined:** ${fmtRelative(member.joinedTimestamp)}`,
      `> **Roles:** ${rolesLine}`,
      `> **Members:** \`${member.guild.memberCount}\``,
    ];
    if (kickAudit?.executor) {
      meta.push(`> **Kicked by:** ${fmtUserLine(kickAudit.executor)}`);
      if (kickAudit.reason) meta.push(`> **Reason:** ${kickAudit.reason.slice(0, 300)}`);
    }

    const container = buildContainer({
      color: COLORS.DANGER,
      header: kickAudit ? '## User Kicked' : '## User Left',
      thumbnailUrl: member.user?.displayAvatarURL({ size: 256 }),
      sections: [meta.join('\n')],
      footer: logFooter('Member Log'),
    });

    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:memberLeave]', error.message);
  }
}

async function logMemberUpdate(oldMember, newMember) {
  if (!newMember?.guild) return;
  try {
    // 1. Timeout (Mute / Unmute) — Sapphire style in mod log
    const oldTo = oldMember?.communicationDisabledUntilTimestamp || 0;
    const newTo = newMember?.communicationDisabledUntilTimestamp || 0;
    if (oldTo !== newTo && !wasRecentlyLoggedByMod(newMember.guild.id, newMember.id, 'timeout')) {
      const modChannel = await resolveLogChannel(newMember.guild, 'mod');
      if (modChannel) {
        const applied = newTo > Date.now();
        const audit = await fetchRecentAuditEntry(newMember.guild, AuditLogEvent.MemberUpdate, newMember.id, 6_000);
        const caseNo = await safeCreateCase(newMember.guild, {
          action: applied ? 'Mute' : 'Unmute',
          moderatorId: audit?.executor?.id || null,
          targetId: newMember.id,
          reason: audit?.reason || (applied ? 'Timeout applied' : 'Expired / removed'),
          duration: applied ? `Until <t:${Math.floor(newTo / 1000)}:R>` : null,
        });
        const lines = [
          `> **User:** ${fmtUserLine(newMember.user)}`,
          `> **Reason:** ${audit?.reason ? audit.reason.slice(0, 300) : (applied ? 'No reason provided' : 'Expired / removed')}`,
        ];
        if (applied) lines.push(`> **Ends:** ${fmtRelative(newTo)}`);
        if (audit?.executor) lines.push(`> **By:** ${fmtUserLine(audit.executor)}`);

        const container = buildContainer({
          color: applied ? COLORS.WARNING : COLORS.SUCCESS,
          header: `## ${applied ? 'Mute' : 'Unmute'}${caseNo ? ` \`#${caseNo}\`` : ''}`,
          thumbnailUrl: newMember.user?.displayAvatarURL({ size: 256 }),
          sections: [lines.join('\n')],
          footer: logFooter('Moderation Log'),
        });
        await sendLogPayload(modChannel, container);
      }
    }

    const memberLogChannel = await resolveLogChannel(newMember.guild, 'member');
    if (!memberLogChannel) return;

    // 2. Nickname change
    if (oldMember?.nickname !== newMember?.nickname) {
      const container = buildContainer({
        color: COLORS.CYAN,
        header: '## Nickname Changed',
        thumbnailUrl: newMember.user?.displayAvatarURL({ size: 256 }),
        sections: [
          `> **User:** ${fmtUserLine(newMember.user)}\n> **Before:** \`${oldMember?.nickname || newMember.user.username}\`\n> **After:** \`${newMember?.nickname || newMember.user.username}\``,
        ],
        footer: logFooter('Member Log'),
      });
      await sendLogPayload(memberLogChannel, container);
    }

    // 3. Role changes
    const oldRoles = oldMember?.roles?.cache;
    const newRoles = newMember?.roles?.cache;
    if (oldRoles && newRoles) {
      const added = [...newRoles.values()].filter((r) => !oldRoles.has(r.id) && r.id !== newMember.guild.id);
      const removed = [...oldRoles.values()].filter((r) => !newRoles.has(r.id) && r.id !== newMember.guild.id);
      if (added.length > 0 || removed.length > 0) {
        const audit = await fetchRecentAuditEntry(newMember.guild, AuditLogEvent.MemberRoleUpdate, newMember.id, 6_000);
        const lines = [`> **User:** ${fmtUserLine(newMember.user)}`];
        if (added.length > 0) lines.push(`> **Added:** ${added.map((r) => `<@&${r.id}>`).join(' ')}`);
        if (removed.length > 0) lines.push(`> **Removed:** ${removed.map((r) => `<@&${r.id}>`).join(' ')}`);
        if (audit?.executor) lines.push(`> **By:** ${fmtUserLine(audit.executor)}`);

        const container = buildContainer({
          color: COLORS.BRAND,
          header: '## Roles Updated',
          thumbnailUrl: newMember.user?.displayAvatarURL({ size: 256 }),
          sections: [lines.join('\n')],
          footer: logFooter('Member Log'),
        });
        await sendLogPayload(memberLogChannel, container);
      }
    }
  } catch (error) {
    console.error('[audit:memberUpdate]', error.message);
  }
}

async function logVoiceEvent(oldState, newState) {
  const guild = newState?.guild || oldState?.guild;
  const member = newState?.member || oldState?.member;
  if (!guild || !member || member.user?.bot) return;

  try {
    const sourceChannelId = newState.channelId || oldState.channelId || null;
    const logChannel = await resolveLogChannel(guild, 'voice', sourceChannelId);
    if (!logChannel) return;

    const oldCh = oldState.channel;
    const newCh = newState.channel;

    // Join
    if (!oldState.channelId && newState.channelId && newCh) {
      const container = buildContainer({
        color: COLORS.SUCCESS,
        header: '## Voice Joined',
        thumbnailUrl: member.user?.displayAvatarURL({ size: 256 }),
        sections: [
          `> **User:** ${fmtUserLine(member.user)}\n> **Channel:** <#${newCh.id}> · Users: ${fmtUserCount(newCh)}`,
          `\`\`\`ini\nUser    = ${member.id}\nChannel = ${newCh.id}\n\`\`\``,
        ],
        footer: logFooter('Voice Log'),
      });
      await sendLogPayload(logChannel, container);
      return;
    }

    // Leave
    if (oldState.channelId && !newState.channelId && oldCh) {
      const audit = await fetchFreshAuditEntry(guild, AuditLogEvent.MemberDisconnect, { maxAgeMs: 5_000 });
      const meta = [
        `> **User:** ${fmtUserLine(member.user)}`,
        `> **Channel:** <#${oldCh.id}> · Users: ${fmtUserCount(oldCh)}`,
      ];
      if (audit?.executor) meta.push(`> **Disconnected by:** ${fmtUserLine(audit.executor)}`);
      const container = buildContainer({
        color: COLORS.DANGER,
        header: '## Voice Left',
        thumbnailUrl: member.user?.displayAvatarURL({ size: 256 }),
        sections: [
          meta.join('\n'),
          `\`\`\`ini\nUser    = ${member.id}\nChannel = ${oldCh.id}\n\`\`\``,
        ],
        footer: logFooter('Voice Log'),
      });
      await sendLogPayload(logChannel, container);
      return;
    }

    // Move
    if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId && oldCh && newCh) {
      const audit = await fetchFreshAuditEntry(guild, AuditLogEvent.MemberMove, { expectedChannelId: newCh.id, maxAgeMs: 5_000 });
      const meta = [
        `> **User:** ${fmtUserLine(member.user)}`,
        `> **From:** <#${oldCh.id}> · ${fmtUserCount(oldCh)}`,
        `> **To:** <#${newCh.id}> · ${fmtUserCount(newCh)}`,
      ];
      if (audit?.executor) meta.push(`> **Moved by:** ${fmtUserLine(audit.executor)}`);

      const container = buildContainer({
        color: COLORS.CYAN,
        header: '## Voice Moved',
        thumbnailUrl: member.user?.displayAvatarURL({ size: 256 }),
        sections: [
          meta.join('\n'),
          `\`\`\`ini\nUser = ${member.id}\nOld  = ${oldCh.id}\nNew  = ${newCh.id}\n\`\`\``,
        ],
        footer: logFooter('Voice Log'),
      });
      await sendLogPayload(logChannel, container);
      return;
    }

    // Server Mute / Deafen / Streaming / Camera change (stream/cam opt-in via log_voice_media_enabled)
    const muteChanged = oldState.serverMute !== newState.serverMute;
    const deafChanged = oldState.serverDeaf !== newState.serverDeaf;
    const settings = await getCachedGuildSettings(guild.id).catch(() => null);
    const mediaEnabled = Boolean(settings?.log_voice_media_enabled);
    const streamChanged = mediaEnabled && oldState.streaming !== newState.streaming;
    const videoChanged = mediaEnabled && oldState.selfVideo !== newState.selfVideo;
    if (muteChanged || deafChanged || streamChanged || videoChanged) {
      const changes = [];
      if (muteChanged) changes.push(newState.serverMute ? 'Server Muted' : 'Server Unmuted');
      if (deafChanged) changes.push(newState.serverDeaf ? 'Server Deafened' : 'Server Undeafened');
      if (streamChanged) changes.push(newState.streaming ? 'Go Live ON' : 'Go Live OFF');
      if (videoChanged) changes.push(newState.selfVideo ? 'Camera ON' : 'Camera OFF');
      const audit = (muteChanged || deafChanged)
        ? await fetchRecentAuditEntry(guild, AuditLogEvent.MemberUpdate, member.id, 5_000)
        : null;
      const meta = [
        `> **User:** ${fmtUserLine(member.user)}`,
        `> **Channel:** ${newCh || oldCh ? `<#${(newCh || oldCh).id}>` : 'Unknown'}`,
        `> **Change:** \`${changes.join(' · ')}\``,
      ];
      if (audit?.executor) meta.push(`> **By:** ${fmtUserLine(audit.executor)}`);

      const container = buildContainer({
        color: COLORS.WARNING,
        header: '## Voice State Updated',
        thumbnailUrl: member.user?.displayAvatarURL({ size: 256 }),
        sections: [meta.join('\n')],
        footer: logFooter('Voice Log'),
      });
      await sendLogPayload(logChannel, container);
    }
  } catch (error) {
    console.error('[audit:voice]', error.message);
  }
}

async function logBanChange(ban, isBan = true) {
  const guild = ban?.guild;
  const user = ban?.user;
  if (!guild || !user) return;
  try {
    const actionKey = isBan ? 'ban' : 'unban';
    if (wasRecentlyLoggedByMod(guild.id, user.id, actionKey)) return;

    const logChannel = await resolveLogChannel(guild, 'mod');
    if (!logChannel) return;

    const audit = await fetchRecentAuditEntry(
      guild,
      isBan ? AuditLogEvent.MemberBanAdd : AuditLogEvent.MemberBanRemove,
      user.id,
      6_000
    );
    const reason = audit?.reason || ban.reason || 'No reason provided';
    const caseNo = await safeCreateCase(guild, {
      action: isBan ? 'Ban' : 'Unban',
      moderatorId: audit?.executor?.id || null,
      targetId: user.id,
      reason,
      duration: isBan ? 'Permanent' : null,
    });

    const lines = [
      `> **User:** ${fmtUserLine(user)}`,
      `> **Reason:** ${String(reason).slice(0, 400)}`,
    ];
    if (isBan) lines.push('> **Duration:** Permanent');
    if (audit?.executor) lines.push(`> **By:** ${fmtUserLine(audit.executor)}`);

    const container = buildContainer({
      color: isBan ? COLORS.DANGER : COLORS.SUCCESS,
      header: `## ${isBan ? 'Ban' : 'Unban'}${caseNo ? ` \`#${caseNo}\`` : ''}`,
      thumbnailUrl: user.displayAvatarURL?.({ size: 256 }),
      sections: [lines.join('\n')],
      footer: logFooter('Moderation Log'),
    });

    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:ban]', error.message);
  }
}

async function logChannelEvent(type, channel, oldChannel = null) {
  const guild = channel?.guild;
  if (!guild) return;
  try {
    const logChannel = await resolveLogChannel(guild, 'server');
    if (!logChannel) return;

    const auditType =
      type === 'create'
        ? AuditLogEvent.ChannelCreate
        : type === 'delete'
          ? AuditLogEvent.ChannelDelete
          : AuditLogEvent.ChannelUpdate;
    const audit = await fetchRecentAuditEntry(guild, auditType, channel.id, 6_000);

    const lines = [
      `> **Channel:** ${type === 'delete' ? `\`#${channel.name}\`` : fmtChannelLine(channel)}`,
      `> **Type:** \`${fmtChannelTypeName(channel.type)}\``,
    ];
    if (type === 'update' && oldChannel) {
      const diffs = [];
      if (oldChannel.name !== channel.name) diffs.push(`Name: \`${oldChannel.name}\` → \`${channel.name}\``);
      if (oldChannel.topic !== channel.topic) diffs.push('Topic updated');
      if (oldChannel.rateLimitPerUser !== channel.rateLimitPerUser) {
        diffs.push(`Slowmode: \`${oldChannel.rateLimitPerUser || 0}s\` → \`${channel.rateLimitPerUser || 0}s\``);
      }
      if (oldChannel.nsfw !== channel.nsfw) diffs.push(`NSFW: \`${Boolean(oldChannel.nsfw)}\` → \`${Boolean(channel.nsfw)}\``);
      if (oldChannel.parentId !== channel.parentId) diffs.push('Category changed');
      if (oldChannel.userLimit !== channel.userLimit) diffs.push(`User Limit: \`${oldChannel.userLimit || 0}\` → \`${channel.userLimit || 0}\``);
      if (oldChannel.bitrate !== channel.bitrate) diffs.push(`Bitrate: \`${Math.round((oldChannel.bitrate || 0) / 1000)}kbps\` → \`${Math.round((channel.bitrate || 0) / 1000)}kbps\``);
      const oldOw = oldChannel.permissionOverwrites?.cache?.size;
      const newOw = channel.permissionOverwrites?.cache?.size;
      if (typeof oldOw === 'number' && typeof newOw === 'number' && oldOw !== newOw) {
        diffs.push(`Permissions: \`${oldOw}\` → \`${newOw}\` overwrite(s)`);
      }
      if (diffs.length === 0) return;
      lines.push(`> **Changes:** ${diffs.join(' · ')}`);
    }
    if (audit?.executor) lines.push(`> **By:** ${fmtUserLine(audit.executor)}`);

    const title = type === 'create' ? 'Channel Created' : type === 'delete' ? 'Channel Deleted' : 'Channel Updated';
    const color = type === 'create' ? COLORS.SUCCESS : type === 'delete' ? COLORS.DANGER : COLORS.WARNING;

    const container = buildContainer({
      color,
      header: `## ${title}`,
      sections: [lines.join('\n'), `\`\`\`ini\nChannel = ${channel.id}\n\`\`\``],
      footer: logFooter('Server Log'),
    });

    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:channel]', error.message);
  }
}

async function logRoleEvent(type, role, oldRole = null) {
  const guild = role?.guild;
  if (!guild) return;
  try {
    const logChannel = await resolveLogChannel(guild, 'server');
    if (!logChannel) return;

    const auditType =
      type === 'create'
        ? AuditLogEvent.RoleCreate
        : type === 'delete'
          ? AuditLogEvent.RoleDelete
          : AuditLogEvent.RoleUpdate;
    const audit = await fetchRecentAuditEntry(guild, auditType, role.id, 6_000);

    const lines = [
      `> **Role:** ${type === 'delete' ? `\`@${role.name}\`` : `<@&${role.id}> (\`${role.name}\`)`}`,
      `> **Color:** \`${role.hexColor}\``,
    ];
    if (type === 'update' && oldRole) {
      const diffs = [];
      if (oldRole.name !== role.name) diffs.push(`Name: \`${oldRole.name}\` → \`${role.name}\``);
      if (oldRole.hexColor !== role.hexColor) diffs.push(`Color: \`${oldRole.hexColor}\` → \`${role.hexColor}\``);
      if (oldRole.permissions?.bitfield !== role.permissions?.bitfield) diffs.push('Permissions updated');
      if (oldRole.hoist !== role.hoist) diffs.push(`Hoist: \`${oldRole.hoist}\` → \`${role.hoist}\``);
      if (oldRole.mentionable !== role.mentionable) diffs.push(`Mentionable: \`${oldRole.mentionable}\` → \`${role.mentionable}\``);
      if (diffs.length === 0) return;
      lines.push(`> **Changes:** ${diffs.join(' · ')}`);
    }
    if (audit?.executor) lines.push(`> **By:** ${fmtUserLine(audit.executor)}`);

    const title = type === 'create' ? 'Role Created' : type === 'delete' ? 'Role Deleted' : 'Role Updated';
    const color = type === 'create' ? COLORS.SUCCESS : type === 'delete' ? COLORS.DANGER : COLORS.WARNING;

    const container = buildContainer({
      color,
      header: `## ${title}`,
      sections: [lines.join('\n'), `\`\`\`ini\nRole = ${role.id}\n\`\`\``],
      footer: logFooter('Server Log'),
    });

    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:role]', error.message);
  }
}

async function logInviteEvent(type, invite) {
  const guild = invite?.guild;
  if (!guild) return;
  try {
    const logChannel = await resolveLogChannel(guild, 'server');
    if (!logChannel) return;

    const lines = [
      `> **Code:** \`${invite.code}\``,
      `> **Channel:** ${fmtChannelLine(invite.channel)}`,
    ];
    if (invite.inviter) lines.push(`> **Creator:** ${fmtUserLine(invite.inviter)}`);
    if (type === 'create') {
      lines.push(`> **Max Uses:** \`${invite.maxUses || 'Unlimited'}\``);
      if (invite.expiresTimestamp) lines.push(`> **Expires:** ${fmtRelative(invite.expiresTimestamp)}`);
    }

    const container = buildContainer({
      color: type === 'create' ? COLORS.SUCCESS : COLORS.NEUTRAL,
      header: type === 'create' ? '## Invite Created' : '## Invite Deleted',
      sections: [lines.join('\n')],
      footer: logFooter('Server Log'),
    });

    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:invite]', error.message);
  }
}

async function sendLogTest(guild, category = 'all') {
  const targets = category === 'all' ? LOG_CATEGORIES : [category];
  const sent = [];
  const skipped = [];
  const seenChannels = new Set();

  for (const cat of targets) {
    const ch = await resolveLogChannel(guild, cat);
    if (!ch) {
      skipped.push(cat);
      continue;
    }
    const dedupKey = `${cat === 'all' ? 'all' : ch.id}`;
    if (category === 'all' && seenChannels.has(dedupKey)) {
      sent.push(`${LOG_CATEGORY_LABELS[cat]} → <#${ch.id}>`);
      continue;
    }
    seenChannels.add(dedupKey);
    const container = buildContainer({
      color: COLORS.SUCCESS,
      header: `## Logger Test · ${LOG_CATEGORY_LABELS[cat] || cat}`,
      sections: [`Logging route for **${LOG_CATEGORY_LABELS[cat] || cat}** is working in <#${ch.id}>.`],
      footer: 'Run /logs status to view all routes',
    });
    await sendLogPayload(ch, container);
    sent.push(`${LOG_CATEGORY_LABELS[cat]} → <#${ch.id}>`);
  }

  return { sent, skipped };
}

async function logGuildUpdate(oldGuild, newGuild) {
  if (!newGuild) return;
  try {
    const logChannel = await resolveLogChannel(newGuild, 'server');
    if (!logChannel) return;
    const diffs = [];
    if (oldGuild?.name !== newGuild.name) diffs.push(`Name: \`${oldGuild?.name || '-'}\` → \`${newGuild.name}\``);
    if (oldGuild?.icon !== newGuild.icon) diffs.push('Icon updated');
    if (oldGuild?.banner !== newGuild.banner) diffs.push('Banner updated');
    if (oldGuild?.vanityURLCode !== newGuild.vanityURLCode) {
      diffs.push(`Vanity: \`${oldGuild?.vanityURLCode || 'none'}\` → \`${newGuild.vanityURLCode || 'none'}\``);
    }
    if (oldGuild?.verificationLevel !== newGuild.verificationLevel) {
      diffs.push(`Verification: \`${oldGuild?.verificationLevel}\` → \`${newGuild.verificationLevel}\``);
    }
    if (oldGuild?.afkChannelId !== newGuild.afkChannelId) {
      diffs.push(`AFK VC: ${oldGuild?.afkChannelId ? `<#${oldGuild.afkChannelId}>` : '`none`'} → ${newGuild.afkChannelId ? `<#${newGuild.afkChannelId}>` : '`none`'}`);
    }
    if (diffs.length === 0) return;

    const audit = await fetchRecentAuditEntry(newGuild, AuditLogEvent.GuildUpdate, newGuild.id, 6_000);
    const lines = [`> **Changes:** ${diffs.join(' · ')}`];
    if (audit?.executor) lines.push(`> **By:** ${fmtUserLine(audit.executor)}`);
    const container = buildContainer({
      color: COLORS.BRAND,
      header: '## Server Updated',
      thumbnailUrl: newGuild.iconURL?.({ size: 256 }),
      sections: [lines.join('\n')],
      footer: logFooter('Server Log'),
    });
    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:guildUpdate]', error.message);
  }
}

async function logThreadEvent(type, thread) {
  const guild = thread?.guild;
  if (!guild) return;
  try {
    const logChannel = await resolveLogChannel(guild, 'server', thread.parentId || null);
    if (!logChannel) return;
    const lines = [
      `> **Thread:** ${type === 'delete' ? `\`${thread.name}\`` : `<#${thread.id}> (\`${thread.name}\`)`}`,
      `> **Parent:** ${thread.parentId ? `<#${thread.parentId}>` : 'Unknown'}`,
    ];
    if (thread.ownerId) lines.push(`> **Owner:** <@${thread.ownerId}>`);
    const container = buildContainer({
      color: type === 'create' ? COLORS.SUCCESS : COLORS.DANGER,
      header: type === 'create' ? '## Thread Created' : '## Thread Deleted',
      sections: [lines.join('\n'), `\`\`\`ini\nThread = ${thread.id}\n\`\`\``],
      footer: logFooter('Server Log'),
    });
    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:thread]', error.message);
  }
}

async function logEmojiEvent(type, emoji) {
  const guild = emoji?.guild;
  if (!guild) return;
  try {
    const logChannel = await resolveLogChannel(guild, 'server');
    if (!logChannel) return;
    const auditType = type === 'create' ? AuditLogEvent.EmojiCreate : AuditLogEvent.EmojiDelete;
    const audit = await fetchRecentAuditEntry(guild, auditType, emoji.id, 6_000);
    const lines = [
      `> **Emoji:** \`:${emoji.name}:\` (${emoji.animated ? 'Animated' : 'Static'})`,
    ];
    if (audit?.executor) lines.push(`> **By:** ${fmtUserLine(audit.executor)}`);
    const container = buildContainer({
      color: type === 'create' ? COLORS.SUCCESS : COLORS.DANGER,
      header: type === 'create' ? '## Emoji Created' : '## Emoji Deleted',
      thumbnailUrl: type === 'create' ? emoji.imageURL?.({ size: 128 }) : undefined,
      sections: [lines.join('\n'), `\`\`\`ini\nEmoji = ${emoji.id}\n\`\`\``],
      footer: logFooter('Server Log'),
    });
    await sendLogPayload(logChannel, container);
  } catch (error) {
    console.error('[audit:emoji]', error.message);
  }
}

module.exports = {
  LOG_CATEGORIES,
  LOG_CATEGORY_LABELS,
  fetchFreshAuditEntry,
  isLogChannelOrIgnored,
  logBanChange,
  logChannelEvent,
  logEmojiEvent,
  logGuildUpdate,
  logHoneypotTrigger,
  logInviteEvent,
  logMemberJoin,
  logMemberLeave,
  logMemberUpdate,
  logMessageBulkDelete,
  logMessageDelete,
  logMessageEdit,
  logModAction,
  logRoleEvent,
  logThreadEvent,
  logVoiceEvent,
  markInternalBotDelete,
  markRecentModAction,
  resolveLogChannel,
  resolveLogChannelId,
  sendLogTest,
  wasRecentlyLoggedByMod,
};
