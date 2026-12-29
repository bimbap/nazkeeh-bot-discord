'use strict';

const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
} = require('discord.js');
const { COLORS, buildContainer, v2Payload } = require('../../../ui/v2');
const { resolveGuildChannel, resolveGuildMember } = require('../parser');

const CONFIRM_TTL_MS = 30_000;
const CONFIRM_REQUIRED_ACTIONS = new Set([
  'ban',
  'channel_delete',
  'role_delete',
  'category_clone',
  'voice_mute_all',
]);

const pendingConfirmations = new Map();

function pruneConfirmations() {
  const now = Date.now();
  for (const [token, entry] of pendingConfirmations.entries()) {
    if (entry.expiresAt <= now) pendingConfirmations.delete(token);
  }
}

function formatMinutesLabel(mins) {
  const m = Math.max(1, Math.floor(Number(mins) || 0));
  if (m % 1440 === 0) return `${m / 1440}d`;
  if (m % 60 === 0) return `${m / 60}h`;
  return `${m}m`;
}

function buildResultPayload(title, body, color = COLORS.SUCCESS, footer = 'Staff Command') {
  const container = buildContainer({
    color,
    header: `## ${title}`,
    sections: [body],
    footer,
  });
  return { ...v2Payload({ container }), allowedMentions: { parse: [] } };
}

function summarizeStepResult(title, body, color = COLORS.SUCCESS, extra = {}) {
  return { title, body, color, ...extra };
}

function normalizeChannelType(val) {
  if (typeof val === 'number') return val;
  const map = {
    text: ChannelType.GuildText,
    voice: ChannelType.GuildVoice,
    category: ChannelType.GuildCategory,
    announcement: ChannelType.GuildAnnouncement,
    stage: ChannelType.GuildStageVoice,
    forum: ChannelType.GuildForum,
  };
  return map[String(val || 'text').toLowerCase()] || ChannelType.GuildText;
}

async function resolveTargetTextChannel(guild, channelId, fallbackChannel, message = null) {
  if (channelId) {
    const ch = resolveGuildChannel(guild, channelId, null, { message })
      || await guild.channels.fetch(channelId).catch(() => null);
    if (ch && ch.isTextBased()) return ch;
  }
  return fallbackChannel?.isTextBased?.() ? fallbackChannel : null;
}

function listVoiceChannelNames(guild, limit = 6) {
  const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
  if (!guild?.channels?.cache) return '';
  return [...guild.channels.cache.values()]
    .filter((c) => voiceTypes.includes(c.type))
    .slice(0, limit)
    .map((c) => `\`${c.name}\``)
    .join(', ');
}

function listCategoryNames(guild, limit = 6) {
  if (!guild?.channels?.cache) return '';
  return [...guild.channels.cache.values()]
    .filter((c) => c.type === ChannelType.GuildCategory)
    .slice(0, limit)
    .map((c) => `\`${c.name}\``)
    .join(', ');
}

function mapPermissionOverwrites(channel) {
  if (!channel?.permissionOverwrites?.cache) return undefined;
  return [...channel.permissionOverwrites.cache.values()].map((ow) => ({
    id: ow.id,
    type: ow.type,
    allow: ow.allow.bitfield,
    deny: ow.deny.bitfield,
  }));
}

async function resolveMemberList(guild, parsed, message) {
  const refs = [];
  if (Array.isArray(parsed.targetUserIds) && parsed.targetUserIds.length > 0) {
    refs.push(...parsed.targetUserIds);
  } else if (parsed.targetUserId) {
    refs.push(parsed.targetUserId);
  } else if (parsed.targetUserRef) {
    refs.push(parsed.targetUserRef);
  }
  const seen = new Set();
  const resolved = [];
  const missing = [];
  for (const ref of refs) {
    const member = await resolveGuildMember(guild, ref, message);
    if (!member) {
      missing.push(String(ref));
      continue;
    }
    if (!seen.has(member.id)) {
      seen.add(member.id);
      resolved.push(member);
    }
  }
  return { resolved, missing };
}

async function cloneCategoryFull(guild, sourceCat, { newName, actorTag }) {
  const createdCat = await guild.channels.create({
    name: String(newName || sourceCat.name).trim().slice(0, 95),
    type: ChannelType.GuildCategory,
    permissionOverwrites: mapPermissionOverwrites(sourceCat),
    reason: `Cloned category by ${actorTag}`,
  });

  const allChildren = [...guild.channels.cache.values()]
    .filter((ch) => ch.parentId === sourceCat.id && ch.type !== ChannelType.GuildCategory)
    .sort((a, b) => (a.rawPosition ?? a.position ?? 0) - (b.rawPosition ?? b.position ?? 0));
  const capped = allChildren.length > 25;
  const targets = allChildren.slice(0, 25);

  let clonedCount = 0;
  let failedCount = 0;
  for (const child of targets) {
    const opts = {
      name: child.name,
      type: child.type,
      parent: createdCat.id,
      permissionOverwrites: mapPermissionOverwrites(child),
      reason: `Cloned from ${sourceCat.name} by ${actorTag}`,
    };
    if (typeof child.topic === 'string') opts.topic = child.topic;
    if (typeof child.nsfw === 'boolean') opts.nsfw = child.nsfw;
    if (typeof child.rateLimitPerUser === 'number') opts.rateLimitPerUser = child.rateLimitPerUser;
    if (child.type === ChannelType.GuildVoice || child.type === ChannelType.GuildStageVoice) {
      if (typeof child.userLimit === 'number') opts.userLimit = child.userLimit;
      if (typeof child.bitrate === 'number') opts.bitrate = child.bitrate;
    }
    const ok = await guild.channels.create(opts).then(() => true).catch(() => false);
    if (ok) clonedCount += 1;
    else failedCount += 1;
  }

  return {
    category: createdCat,
    clonedCount,
    failedCount,
    totalChildren: allChildren.length,
    capped,
  };
}

function queueConfirmation(message, { title, description, confirmLabel, payload }) {
  pruneConfirmations();
  const token = crypto.randomBytes(5).toString('hex');
  pendingConfirmations.set(token, {
    ...payload,
    ownerId: message.author.id,
    guildId: message.guild.id,
    expiresAt: Date.now() + CONFIRM_TTL_MS,
  });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`staff_confirm:${token}`).setLabel(confirmLabel).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`staff_cancel:${token}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
  );
  const card = buildContainer({
    color: COLORS.DANGER,
    header: `## ${title}`,
    sections: [description],
    footer: 'Expires in 30s · Only requester can confirm',
  });
  return message.reply({ ...v2Payload({ container: card, actionRows: [row] }), allowedMentions: { parse: [] } });
}

module.exports = {
  CONFIRM_REQUIRED_ACTIONS,
  pendingConfirmations,
  buildResultPayload,
  cloneCategoryFull,
  formatMinutesLabel,
  listCategoryNames,
  listVoiceChannelNames,
  mapPermissionOverwrites,
  normalizeChannelType,
  queueConfirmation,
  resolveMemberList,
  resolveTargetTextChannel,
  summarizeStepResult,
};
