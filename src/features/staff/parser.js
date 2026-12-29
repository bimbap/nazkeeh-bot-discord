'use strict';

const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { config } = require('../../config');

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const FALLBACK_MODEL = 'gemini-flash-lite-latest';

const SUPPORTED_STAFF_ACTIONS = [
  'help',
  // Giveaway
  'giveaway_start', 'giveaway_end', 'giveaway_reroll',
  // Voice Moderation
  'voice_move', 'voice_kick', 'voice_mute', 'voice_unmute', 'voice_deafen', 'voice_undeafen',
  // Channel Management
  'channel_create', 'channel_edit', 'channel_delete',
  // Role Management & Alignment
  'role_create', 'role_edit', 'role_align', 'role_delete', 'role_add', 'role_remove',
  // Full Moderation
  'warn', 'warn_list', 'warn_clear',
  'timeout', 'untimeout',
  'kick', 'ban', 'unban', 'softban', 'tempban',
  'purge', 'slowmode', 'lock', 'unlock', 'nick',
  // Core Bot & Community
  'poll_create', 'announce', 'say',
  'logs_set', 'logs_toggle', 'logs_ignore',
  'chatter_mode', 'chatter_toggle', 'chatter_ai_toggle',
  'prefix_set', 'tag_set', 'tag_delete', 'reminder_create',
  'music_play', 'music_pause', 'music_skip', 'music_stop', 'music_volume', 'music_join', 'music_leave',
  'tts_say',
];

const ALLOWED_STAFF_PERMS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.MoveMembers,
  PermissionFlagsBits.MuteMembers,
  PermissionFlagsBits.DeafenMembers,
];

const COLOR_MAP = {
  merah: '#ED4245', red: '#ED4245',
  biru: '#3B82F6', blue: '#3B82F6',
  hijau: '#22C55E', ijo: '#22C55E', green: '#22C55E',
  kuning: '#FEE75C', yellow: '#FEE75C',
  ungu: '#9B59B6', purple: '#9B59B6',
  pink: '#EB459E', magenta: '#EB459E',
  cyan: '#00B8D9', tosca: '#00B8D9', aqua: '#00B8D9',
  oranye: '#FF7A00', orange: '#FF7A00', oren: '#FF7A00',
  emas: '#F5A623', gold: '#F5A623',
  putih: '#FFFFFF', white: '#FFFFFF',
  hitam: '#1E1F22', black: '#1E1F22',
  abu: '#747F8D', grey: '#747F8D', gray: '#747F8D',
};

function isExplicitStaffTrigger(strippedText) {
  return /\bperintah(?:in|kan)?\b/i.test(String(strippedText || ''));
}

function isSoftStaffTrigger(strippedText) {
  return /\b(?:minta\s+)?tolong(?:in)?\b/i.test(String(strippedText || ''));
}

function isStaffOrderTrigger(strippedText) {
  return isExplicitStaffTrigger(strippedText) || isSoftStaffTrigger(strippedText);
}

function isStaffMember(member) {
  const perms = member?.permissions;
  if (!perms?.has) return false;
  return ALLOWED_STAFF_PERMS.some((flag) => perms.has(flag));
}

function parseColorHex(input) {
  const raw = String(input || '').trim().toLowerCase();
  if (!raw) return null;
  if (COLOR_MAP[raw]) return COLOR_MAP[raw];
  const hexMatch = raw.match(/#?([0-9a-f]{6})\b/i);
  return hexMatch ? `#${hexMatch[1].toUpperCase()}` : null;
}

function parseNaturalDurationSeconds(text) {
  const str = String(text || '');
  if (!str) return null;
  let totalSec = 0;
  let matched = false;
  const re = /(\d+)\s*(minggu|week|weeks|wk|w|hari|day|days|d|jam|hour|hours|hr|hrs|h|menit|min|mins|minute|minutes|m|detik|sec|secs|second|seconds|s)\b/gi;
  let m;
  while ((m = re.exec(str)) !== null) {
    const val = Number.parseInt(m[1], 10);
    if (!Number.isFinite(val) || val <= 0) continue;
    const unit = m[2].toLowerCase();
    matched = true;
    if (['minggu', 'week', 'weeks', 'wk', 'w'].includes(unit)) totalSec += val * 604_800;
    else if (['hari', 'day', 'days', 'd'].includes(unit)) totalSec += val * 86_400;
    else if (['jam', 'hour', 'hours', 'hr', 'hrs', 'h'].includes(unit)) totalSec += val * 3_600;
    else if (['menit', 'min', 'mins', 'minute', 'minutes', 'm'].includes(unit)) totalSec += val * 60;
    else totalSec += val;
  }
  return matched && totalSec > 0 ? totalSec : null;
}

function parseNaturalDurationMinutes(text, { min = 1, max = 10080 } = {}) {
  const sec = parseNaturalDurationSeconds(text);
  if (!sec) return null;
  const mins = Math.max(1, Math.round(sec / 60));
  return Math.min(max, Math.max(min, mins));
}

function stripOrderLead(text) {
  return String(text || '')
    .replace(/<@!?\d+>/g, ' ')
    .trim()
    .replace(/^(?:(?:eh|oi|woi|bro|min|tolong|gua|gue|gw|aku|saya|coba|gas|langsung|minta)\s+)*(?:perintah(?:in|kan)?|tolong(?:in)?)\s+(?:(?:dong|ya|deh|lu|elu|kamu|bot|anda)\s+)*(?:(?:buat(?!\s+(?:role|channel|ch|vc|voice|kategori|category|forum|stage)\b)|untuk|supaya|agar|tolong|langsung)\s+)?/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAllChannelIds(text) {
  return [...String(text || '').matchAll(/<#(\d{17,20})>/g)].map((m) => m[1]);
}

function extractAllRoleIds(text) {
  return [...String(text || '').matchAll(/<@&(\d{17,20})>/g)].map((m) => m[1]);
}

const SELF_ALIASES = new Set([
  'gua', 'gue', 'gw', 'aku', 'saya', 'ane', 'me', 'self', 'myself',
  'caller', 'author', 'diriku', 'diri sendiri',
]);

const REPLIED_ALIASES = new Set([
  'dia', 'orang ini', 'orangnya', 'dia ini', 'him', 'her', 'them', 'replied',
]);

const HERE_ALIASES = new Set([
  'sini', 'kesini', 'ke sini', 'here', 'vc ini', 'vc gua', 'vc gue', 'vc gw',
  'vc aku', 'current', 'current vc', 'ch ini', 'channel ini',
]);

function normalizeSearchName(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, ' ')
    .replace(/[「」『』【】[\]()（）{}<>〈〉《》|│┃•·]/g, ' ')
    .replace(/[!?.~_#`"'*,:;+=/\\^-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSelfAlias(ref) {
  const n = normalizeSearchName(ref);
  return Boolean(n && SELF_ALIASES.has(n));
}

function isRepliedAlias(ref) {
  const n = normalizeSearchName(ref);
  return Boolean(n && REPLIED_ALIASES.has(n));
}

function isHereAlias(ref) {
  const n = normalizeSearchName(ref);
  return Boolean(n && HERE_ALIASES.has(n));
}

function extractAllTargetUserIds(rawText, message) {
  const botId = message?.client?.user?.id;
  const seen = new Set();
  const out = [];
  for (const m of String(rawText || '').matchAll(/<@!?(\d{17,20})>/g)) {
    const id = m[1];
    if (id && id !== botId && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function extractTargetUserId(rawText, message) {
  return extractAllTargetUserIds(rawText, message)[0] || null;
}

function extractReason(text) {
  const m = String(text || '').match(/\b(?:alasan|reason|karena|soal(?:nya)?)\s*[:=-]?\s*(.+)$/i);
  return m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 300) : null;
}

function cleanChannelQuery(name) {
  return String(name || '')
    .replace(/^(?:di|ke|to|in|from|dari)\s+/i, '')
    .replace(/^(?:channel|ch|vc|voice|kategori|category|ruang|room)\s+/i, '')
    .replace(/^["'#]+|["']+$/g, '')
    .trim();
}

function resolveGuildChannel(guild, idOrName, preferredTypes = null, { message = null } = {}) {
  if (!idOrName) return null;
  const raw = String(idOrName).trim();
  const idMatch = raw.match(/<#(\d{17,20})>/) || raw.match(/^(\d{17,20})$/);
  if (idMatch) {
    const byId = guild?.channels?.cache?.get(idMatch[1]) || null;
    if (byId && (!preferredTypes || preferredTypes.includes(byId.type))) return byId;
    if (raw.match(/^<#(\d{17,20})>$/) || raw.match(/^(\d{17,20})$/)) return null;
  }

  const scrubbed = raw.replace(/<#\d{17,20}>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!scrubbed) return null;

  const isVoiceQuery = Array.isArray(preferredTypes)
    && preferredTypes.every((t) => t === ChannelType.GuildVoice || t === ChannelType.GuildStageVoice);
  if (isHereAlias(scrubbed) || isHereAlias(cleanChannelQuery(scrubbed))) {
    if (isVoiceQuery) return message?.member?.voice?.channel || null;
    return message?.channel || message?.member?.voice?.channel || null;
  }

  if (!guild?.channels?.cache) return null;
  const cleaned = cleanChannelQuery(scrubbed);
  const query = normalizeSearchName(cleaned);
  if (!query) return null;

  const pool = [...guild.channels.cache.values()].filter(
    (ch) => !preferredTypes || preferredTypes.includes(ch.type)
  );
  const exact = pool.find((ch) => normalizeSearchName(ch.name) === query);
  if (exact) return exact;
  const prefix = pool.find((ch) => normalizeSearchName(ch.name).startsWith(query));
  if (prefix) return prefix;
  return pool.find((ch) => normalizeSearchName(ch.name).includes(query)) || null;
}

async function resolveGuildMember(guild, ref, message = null) {
  if (!guild || ref === null || ref === undefined) return null;
  const raw = String(ref).trim();
  if (!raw) return null;

  if (isSelfAlias(raw)) {
    if (message?.member) return message.member;
    if (message?.author?.id) return guild.members.fetch(message.author.id).catch(() => null);
    return null;
  }

  if (isRepliedAlias(raw)) {
    let repliedId = message?.mentions?.repliedUser?.id || null;
    if (!repliedId && message?.reference?.messageId && message?.channel?.messages?.fetch) {
      const refMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
      repliedId = refMsg?.author?.id || null;
    }
    if (repliedId) return guild.members.fetch(repliedId).catch(() => null);
    return null;
  }

  const idMatch = raw.match(/<@!?(\d{17,20})>/) || raw.match(/^(\d{17,20})$/);
  if (idMatch) {
    return guild.members.fetch(idMatch[1]).catch(() => null);
  }

  const query = normalizeSearchName(raw.replace(/^@+/, ''));
  if (!query) return null;

  if (guild.members?.cache?.size) {
    const members = [...guild.members.cache.values()];
    const fields = (m) => [m.displayName, m.nickname, m.user?.globalName, m.user?.username].map(normalizeSearchName).filter(Boolean);
    const exact = members.find((m) => fields(m).includes(query));
    if (exact) return exact;
    const prefix = members.find((m) => fields(m).some((f) => f.startsWith(query)));
    if (prefix) return prefix;
    const partial = members.find((m) => fields(m).some((f) => f.includes(query)));
    if (partial) return partial;
  }

  if (typeof guild.members?.fetch === 'function') {
    const fetched = await guild.members.fetch({ query: raw.replace(/^@+/, ''), limit: 5 }).catch(() => null);
    if (fetched?.size) {
      const list = [...fetched.values()];
      const fields = (m) => [m.displayName, m.nickname, m.user?.globalName, m.user?.username].map(normalizeSearchName).filter(Boolean);
      return (
        list.find((m) => fields(m).includes(query)) ||
        list.find((m) => fields(m).some((f) => f.startsWith(query))) ||
        list[0]
      );
    }
  }
  return null;
}

function resolveGuildRole(guild, idOrName) {
  if (!guild?.roles?.cache || !idOrName) return null;
  const raw = String(idOrName).trim();
  const idMatch = raw.match(/<@&(\d{17,20})>/) || raw.match(/^(\d{17,20})$/);
  if (idMatch) return guild.roles.cache.get(idMatch[1]) || null;

  const query = raw.replace(/^role\s+/i, '').replace(/^[@"'`]+|["'`]+$/g, '').trim().toLowerCase();
  if (!query) return null;
  const pool = [...guild.roles.cache.values()].filter((r) => r.id !== guild.id);
  return (
    pool.find((r) => r.name.toLowerCase() === query) ||
    pool.find((r) => r.name.toLowerCase().includes(query)) ||
    null
  );
}

function detectChannelType(text) {
  if (/\b(?:voice|vc|suara)\b/i.test(text)) return ChannelType.GuildVoice;
  if (/\b(?:kategori|category)\b/i.test(text)) return ChannelType.GuildCategory;
  if (/\b(?:announcement|pengumuman|news)\b/i.test(text)) return ChannelType.GuildAnnouncement;
  if (/\b(?:stage|panggung)\b/i.test(text)) return ChannelType.GuildStageVoice;
  if (/\b(?:forum)\b/i.test(text)) return ChannelType.GuildForum;
  return ChannelType.GuildText;
}

function parseStaffOrderLocal(rawText, message = null) {
  const original = String(rawText || '');
  const cmd = stripOrderLead(original);
  if (!cmd) return null;

  const channelIds = extractAllChannelIds(cmd);
  const firstChannelId = channelIds[0] || message?.channel?.id || null;
  const roleIds = extractAllRoleIds(cmd);
  const targetUserIds = extractAllTargetUserIds(original, message);
  const targetUserId = targetUserIds[0] || null;

  // 0. Help / list
  if (/^(?:help|list|bantuan|menu|daftar|apa aja)$/i.test(cmd)) {
    return { action: 'help' };
  }

  // 1. Giveaway
  if (/\b(?:reroll)\s+giveaway\b/i.test(cmd)) {
    const idMatch = cmd.match(/\b(\d{17,20})\b/);
    return idMatch ? { action: 'giveaway_reroll', messageId: idMatch[1] } : null;
  }
  if (/\b(?:akhiri|stop|selesai(?:kan)?|end)\s+giveaway\b/i.test(cmd)) {
    const idMatch = cmd.match(/\b(\d{17,20})\b/);
    return idMatch ? { action: 'giveaway_end', messageId: idMatch[1] } : null;
  }
  if (/\bgiveaway\b/i.test(cmd)) {
    const durationMinutes = parseNaturalDurationMinutes(cmd, { min: 1, max: 10080 }) || 60;
    const winnerMatch = cmd.match(/(\d{1,2})\s*(?:pemenang|winner|winners)\b/i);
    const winners = winnerMatch ? Math.min(10, Math.max(1, Number.parseInt(winnerMatch[1], 10))) : 1;
    const prize = cmd
      .replace(/^.*?\bgiveaway\b\s*/i, '')
      .replace(/\b(?:di|ke|in)\s+(?:channel|ch)?\s*<#\d{17,20}>/gi, ' ')
      .replace(/<#\d{17,20}>/g, ' ')
      .replace(/\b(?:dengan|selama|for|with)?\s*(?:durasi|waktu|duration)?\s*(?:selama|for)?\s*\d+\s*(?:minggu|week|weeks|wk|w|hari|day|days|d|jam|hour|hours|hr|hrs|h|menit|min|mins|minute|minutes|m|detik|sec|secs|second|seconds|s)\b/gi, ' ')
      .replace(/\b(?:untuk|dengan|for|with)?\s*\d{1,2}\s*(?:pemenang|winner|winners)\b/gi, ' ')
      .replace(/\b(?:hadiah|prize)\s*[:=-]?\s*/gi, ' ')
      .replace(/\b(?:selama|dengan|durasi|duration)\s*$/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!prize) return null;
    return { action: 'giveaway_start', prize: prize.slice(0, 200), channelId: firstChannelId, durationMinutes, winners };
  }

  // 2. Voice move (single member, self/replied/plain-name, multi-user, OR move all from VC)
  if (/\b(?:pindah(?:in|kan)?|geser|tarik|seret|move)\b/i.test(cmd) && !/\brole\b/i.test(cmd) && !/\bposisi\b/i.test(cmd)) {
    const moveAll = /\b(?:semua|all|anak[- ]?anak)\b/i.test(cmd);
    if (moveAll && channelIds.length >= 2) {
      return { action: 'voice_move', moveAll: true, sourceChannelRef: channelIds[0], destChannelRef: channelIds[1] };
    }
    if (moveAll) {
      const m = cmd.match(/\b(?:dari|di|from)\s+(?:vc|voice|channel)?\s*(.+?)\s+(?:ke|to)\s+(?:vc|voice|channel)?\s*(.+)$/i);
      if (m) {
        return { action: 'voice_move', moveAll: true, sourceChannelRef: m[1].trim(), destChannelRef: m[2].trim() };
      }
      const destOnly = cmd.match(/\b(?:ke|to)\s+(?:vc|voice|channel)?\s*(.+)$/i);
      if (destOnly) {
        return { action: 'voice_move', moveAll: true, sourceChannelRef: null, destChannelRef: destOnly[1].trim() };
      }
    }
    const destMatch = cmd.match(/\b(?:ke|to)\s+(?:vc|voice|channel)?\s*(.+)$/i);
    const destRef = channelIds[0] || (destMatch ? destMatch[1].trim() : null);
    if (destRef) {
      if (targetUserIds.length > 1) {
        return { action: 'voice_move', moveAll: false, targetUserIds, destChannelRef: destRef };
      }
      if (targetUserId) {
        return { action: 'voice_move', moveAll: false, targetUserId, targetUserIds: [targetUserId], destChannelRef: destRef };
      }
      const refMatch = cmd.match(/\b(?:pindah(?:in|kan)?|geser|tarik|seret|move)\s+(?:si\s+)?(.+?)\s+(?:ke|to)\s+/i);
      const rawRef = refMatch ? refMatch[1].replace(/\s+/g, ' ').trim() : '';
      if (rawRef && !/\b(?:semua|all|anak[- ]?anak)\b/i.test(rawRef)) {
        return { action: 'voice_move', moveAll: false, targetUserRef: rawRef, destChannelRef: destRef };
      }
    }
  }

  // 3. Voice kick / mute / unmute / deafen / undeafen (mention, multi-user, self, replied, or plain name)
  {
    const extractVoiceRef = (re) => {
      const m = cmd.match(re);
      const r = m?.[1]?.replace(/\b(?:di|dari|in|from)\s+(?:vc|voice|channel)\b.*$/i, '').replace(/\s+/g, ' ').trim();
      return r || null;
    };
    const buildVoicePayload = (action, refRegex) => {
      if (targetUserIds.length > 1) return { action, targetUserIds, reason: extractReason(cmd) };
      if (targetUserId) return { action, targetUserId, targetUserIds: [targetUserId], reason: extractReason(cmd) };
      const ref = extractVoiceRef(refRegex);
      if (ref) return { action, targetUserRef: ref, reason: extractReason(cmd) };
      return null;
    };
    if (/\b(?:undeafen|un-deafen|buka deaf|lepas deaf|cabut deaf)\b/i.test(cmd)) {
      const p = buildVoicePayload('voice_undeafen', /\b(?:undeafen|un-deafen|buka deaf|lepas deaf|cabut deaf)\s+(?:si\s+)?(.+?)(?:\s+(?:alasan|reason|karena)\b|$)/i);
      if (p) return p;
    }
    if (/\b(?:deafen|deaf|tuliin)\b/i.test(cmd)) {
      const p = buildVoicePayload('voice_deafen', /\b(?:deafen|deaf|tuliin)\s+(?:si\s+)?(.+?)(?:\s+(?:alasan|reason|karena)\b|$)/i);
      if (p) return p;
    }
    if (/\b(?:vc|voice)\b/i.test(cmd) && /\b(?:kick|dc|disconnect|keluarin|usir|tendang)\b/i.test(cmd)) {
      const p = buildVoicePayload('voice_kick', /\b(?:kick|dc|disconnect|keluarin|usir|tendang)\s+(?:dari\s+(?:vc|voice)\s+)?(?:vc\s+|voice\s+)?(?:si\s+)?(.+?)(?:\s+(?:alasan|reason|karena|dari\s+vc|dari\s+voice)\b|$)/i);
      if (p) return p;
    }
    if (/\b(?:vc|voice)\b/i.test(cmd) && /\b(?:unmute|buka mute|lepas mute)\b/i.test(cmd)) {
      const p = buildVoicePayload('voice_unmute', /\b(?:unmute|buka mute|lepas mute)\s+(?:vc\s+|voice\s+)?(?:si\s+)?(.+?)(?:\s+(?:alasan|reason|karena|di\s+vc|di\s+voice)\b|$)/i);
      if (p) return p;
    }
    if (/\b(?:vc|voice)\b/i.test(cmd) && /\b(?:mute|bungkam)\b/i.test(cmd)) {
      const p = buildVoicePayload('voice_mute', /\b(?:mute|bungkam)\s+(?:vc\s+|voice\s+)?(?:si\s+)?(.+?)(?:\s+(?:alasan|reason|karena|di\s+vc|di\s+voice)\b|$)/i);
      if (p) return p;
    }
  }

  // 4. Role CRUD & Position Alignment
  if (/\brole\b/i.test(cmd)) {
    // Align / reorder role position
    if (/\b(?:align|atur|urut(?:in|kan)?|pindah(?:in|kan)?|taruh|geser|posisi)\b/i.test(cmd) && /\b(?:atas|bawah|above|below|under|top|bottom)\b/i.test(cmd)) {
      const above = /\b(?:atas|above|top)\b/i.test(cmd);
      if (roleIds.length >= 2) {
        return { action: 'role_align', roleRef: roleIds[0], anchorRef: roleIds[1], position: above ? 'above' : 'below' };
      }
      const m = cmd.match(/\brole\s+(.+?)\s+(?:di\s+)?(?:atas|bawah|above|below|under)\s+(?:role\s+)?(.+)$/i);
      if (m) {
        return { action: 'role_align', roleRef: m[1].trim(), anchorRef: m[2].trim(), position: above ? 'above' : 'below' };
      }
    }

    // Create role
    if (/\b(?:buat|bikin|create|tambah)\s+role\b/i.test(cmd)) {
      const colorWord = cmd.match(/\bwarna\s+(#?[0-9a-f]{6}|[a-z]+)\b/i) || cmd.match(/\bcolor\s+(#?[0-9a-f]{6}|[a-z]+)\b/i);
      const color = colorWord ? parseColorHex(colorWord[1]) : parseColorHex(cmd);
      const hoist = /\b(?:hoist|pisah(?:kan)?|tampil(?:in)?\s+terpisah)\b/i.test(cmd);
      const mentionable = /\b(?:mentionable|bisa\s+di[- ]?tag|bisa\s+di[- ]?mention)\b/i.test(cmd);
      const name = cmd
        .replace(/^.*?\b(?:buat|bikin|create|tambah)\s+role\b\s*/i, '')
        .replace(/\b(?:warna|color)\s+(#?[0-9a-f]{6}|[a-z]+)\b/gi, ' ')
        .replace(/\b(?:hoist|pisah(?:kan)?|tampil(?:in)?\s+terpisah|mentionable|bisa\s+di[- ]?tag|bisa\s+di[- ]?mention|dengan)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^["']|["']$/g, '');
      if (name) {
        return { action: 'role_create', name: name.slice(0, 90), color, hoist, mentionable };
      }
    }

    // Delete role
    if (/\b(?:hapus|delete|buang)\s+role\b/i.test(cmd)) {
      const ref = roleIds[0] || cmd.replace(/^.*?\b(?:hapus|delete|buang)\s+role\b\s*/i, '').trim();
      if (ref) return { action: 'role_delete', roleRef: ref };
    }

    // Edit role
    if (/\b(?:edit|ubah|ganti|rename)\s+role\b/i.test(cmd)) {
      const ref = roleIds[0] || (cmd.match(/\b(?:edit|ubah|ganti|rename)\s+role\s+(\S+)/i)?.[1] || null);
      const renameMatch = cmd.match(/\b(?:jadi|to|nama(?:nya)?\s+jadi)\s+["']?([^"']+?)["']?(?:\s+warna|\s+color|\s+hoist|\s+mentionable|$)/i);
      const colorWord = cmd.match(/\b(?:warna|color)\s+(#?[0-9a-f]{6}|[a-z]+)\b/i);
      const hoist = /\b(?:hoist|pisah(?:kan)?)\b/i.test(cmd) ? !/\b(?:unhoist|no\s+hoist|jangan\s+pisah|matikan\s+hoist)\b/i.test(cmd) : null;
      const mentionable = /\bmentionable\b/i.test(cmd) ? !/\b(?:not|tidak|non)\s*mentionable\b/i.test(cmd) : null;
      if (ref) {
        return {
          action: 'role_edit',
          roleRef: ref,
          newName: renameMatch ? renameMatch[1].trim().slice(0, 90) : null,
          color: colorWord ? parseColorHex(colorWord[1]) : null,
          hoist,
          mentionable,
        };
      }
    }

    // Add / Remove role from user(s) (mention or fuzzy role name)
    if (targetUserIds.length > 0 && (/\b(?:cabut|hapus|remove|lepas|copot)\s+role\b/i.test(cmd) || /\b(?:kasih|tambah|beri|add|give)\s+role\b/i.test(cmd))) {
      const isRemove = /\b(?:cabut|hapus|remove|lepas|copot)\s+role\b/i.test(cmd);
      let roleRef = roleIds[0] || null;
      if (!roleRef) {
        const rm = cmd.match(/\brole\s+(.+?)\s+(?:ke|untuk|dari|from|to)\s+<@!?\d{17,20}>/i)
          || cmd.match(/\brole\s+([^<]+?)$/i);
        if (rm?.[1]) roleRef = rm[1].replace(/\s+/g, ' ').trim();
      }
      if (roleRef) {
        return {
          action: isRemove ? 'role_remove' : 'role_add',
          targetUserId,
          targetUserIds,
          roleId: roleRef,
          roleRef,
        };
      }
    }
  }

  // 5. Channel CRUD
  if (/\b(?:buat|bikin|create|tambah)\s+(?:channel|ch|vc|voice|kategori|category|forum|stage)\b/i.test(cmd)) {
    const channelType = detectChannelType(cmd);
    const cloneClauseRe = /(?:\bdengan\s+)?\b(?:akses|izin|perm|permissions?)\s+(?:yang\s+)?(?:sama\s+)?(?:kaya|kayak|seperti|dari|like|from)\s+(.+?)(?=\s+(?:di\s+(?:kategori|category)|under|dalam\s+kategori|di\s+bawah\s+kategori)\b|$)|\bcopy\s+(?:akses|izin|perm|permissions?)\s+(?:dari|from)\s+(.+?)(?=\s+(?:di\s+(?:kategori|category)|under|dalam\s+kategori|di\s+bawah\s+kategori)\b|$)/i;
    const cloneMatch = cmd.match(cloneClauseRe);
    const clonePermissionsFromRef = (cloneMatch?.[1] || cloneMatch?.[2] || '').trim() || null;

    const parentClauseRe = /\b(?:di\s+kategori|di\s+category|under|dalam\s+kategori|di\s+bawah\s+kategori)\s+(.+?)(?=\s+(?:(?:dengan\s+)?(?:akses|izin|perm|permissions?)\b|copy\s+(?:akses|izin|perm|permissions?)\b|sama\s+(?:kaya|kayak|seperti)\b)|$)/i;
    const parentMatch = cmd.match(parentClauseRe);
    const parentRef = parentMatch ? parentMatch[1].trim() : null;

    const name = cmd
      .replace(/^.*?\b(?:buat|bikin|create|tambah)\s+(?:channel|ch|vc|voice|kategori|category|forum|stage)(?:\s+(?:text|voice|vc|suara|lagi|baru))*\b\s*/i, '')
      .replace(/^(?:(?:yang|dengan)\s+)?(?:nama(?:nya)?|bernama|titled?|named)\s*[:=-]?\s*/i, '')
      .replace(cloneClauseRe, ' ')
      .replace(parentClauseRe, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["'#]+|["']+$/g, '');
    if (name) {
      return {
        action: 'channel_create',
        name: name.slice(0, 95),
        channelType,
        parentRef,
        clonePermissionsFromRef,
      };
    }
  }

  if (/\b(?:hapus|delete)\s+(?:channel|ch|vc|kategori|category)\b/i.test(cmd)) {
    const ref = channelIds[0] || cmd.replace(/^.*?\b(?:hapus|delete)\s+(?:channel|ch|vc|kategori|category)\b\s*/i, '').trim();
    if (ref) return { action: 'channel_delete', channelRef: ref };
  }

  if (/\b(?:edit|ubah|ganti|rename)\s+(?:nama\s+)?(?:channel|ch|vc|topik|topic)\b/i.test(cmd)) {
    const ref = channelIds[0] || (cmd.match(/\b(?:channel|ch|vc)\s+(\S+)/i)?.[1] || message?.channel?.id);
    const renameMatch = cmd.match(/\b(?:jadi|ke|to)\s+["'#]?([^"']+?)["']?(?:\s+topik|\s+topic|\s+slowmode|$)/i);
    const topicMatch = cmd.match(/\b(?:topik|topic)\s*(?:jadi|:|=)?\s+(.+)$/i);
    const slowMatch = cmd.match(/\bslowmode\s+(\d+\s*[a-z]*)/i);
    const limitMatch = cmd.match(/\blimit\s+(\d{1,2})\b/i);
    if (ref) {
      return {
        action: 'channel_edit',
        channelRef: ref,
        newName: topicMatch && !/\brename|nama\b/i.test(cmd) ? null : (renameMatch ? renameMatch[1].trim().slice(0, 95) : null),
        topic: topicMatch ? topicMatch[1].trim().slice(0, 500) : null,
        slowmodeSec: slowMatch ? (parseNaturalDurationSeconds(slowMatch[1]) || 0) : null,
        userLimit: limitMatch ? Math.min(99, Math.max(0, Number.parseInt(limitMatch[1], 10))) : null,
      };
    }
  }

  // 6. Poll create
  if (/\b(?:poll|polling|voting|vote)\b/i.test(cmd)) {
    const body = cmd
      .replace(/^.*?\b(?:poll|polling|voting|vote)\b\s*/i, '')
      .replace(/\b(?:di|ke|in)\s+(?:channel|ch)?\s*<#\d{17,20}>/gi, ' ')
      .replace(/<#\d{17,20}>/g, ' ')
      .trim();
    if (body.includes('|')) {
      const parts = body.split('|').map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 3) {
        return { action: 'poll_create', question: parts[0].slice(0, 240), options: parts.slice(1, 5).map((o) => o.slice(0, 72)), channelId: firstChannelId };
      }
    }
    const optMatch = body.match(/^(.*?)\s+(?:opsi|pilihan|options?)\s*[:=-]?\s*(.+)$/i);
    if (optMatch) {
      const q = optMatch[1].trim();
      const opts = optMatch[2].split(/[,/|]|\batau\b|\bor\b/i).map((o) => o.trim()).filter(Boolean).slice(0, 4);
      if (q && opts.length >= 2) {
        return { action: 'poll_create', question: q.slice(0, 240), options: opts.map((o) => o.slice(0, 72)), channelId: firstChannelId };
      }
    }
  }

  // 7. Logs route
  if (/\b(?:log|logs|logger)\b/i.test(cmd) && channelIds[0]) {
    if (/\b(?:ignore|abaikan)\b/i.test(cmd)) return { action: 'logs_ignore', channelId: channelIds[0] };
    let category = 'all';
    if (/\b(?:pesan|message|messages|edit|delete)\b/i.test(cmd)) category = 'message';
    else if (/\b(?:mod|moderasi|moderation|ban|kick|mute|honeypot)\b/i.test(cmd)) category = 'mod';
    else if (/\b(?:member|members|join|leave|role|nick)\b/i.test(cmd)) category = 'member';
    else if (/\b(?:voice|vc)\b/i.test(cmd)) category = 'voice';
    else if (/\b(?:server|channel|invite)\b/i.test(cmd)) category = 'server';
    return { action: 'logs_set', category, channelId: channelIds[0] };
  }

  // 8. Chatter & Prefix config
  if (/\b(?:mode\s+chatter|chatter\s+mode|mode\s+ngobrol)\b/i.test(cmd)) {
    if (/\bsantai\b/i.test(cmd)) return { action: 'chatter_mode', mode: 'santai' };
    if (/\bcampur\b/i.test(cmd)) return { action: 'chatter_mode', mode: 'campur' };
    if (/\btongkrongan|savage\b/i.test(cmd)) return { action: 'chatter_mode', mode: 'tongkrongan' };
  }
  if (/\bprefix\b/i.test(cmd)) {
    const m = cmd.match(/\bprefix\s+(?:jadi|ke|to|=)?\s*(\S{1,5})\b/i);
    if (m) return { action: 'prefix_set', prefix: m[1].trim() };
  }

  // 9. Music / TTS quick commands
  if (/\b(?:skip|next)\s*(?:lagu|music|musik|track)?\b/i.test(cmd)) return { action: 'music_skip' };
  if (/\b(?:pause|resume|jeda)\s*(?:lagu|music|musik)?\b/i.test(cmd)) return { action: 'music_pause' };
  if (/\b(?:stop)\s+(?:lagu|music|musik)\b/i.test(cmd)) return { action: 'music_stop' };
  if (/\b(?:keluar|leave|dc|disconnect)\s+(?:dari\s+)?(?:vc|voice)\b/i.test(cmd)) return { action: 'music_leave' };
  if (/\b(?:masuk|join)\s+(?:ke\s+)?(?:vc|voice)(?:\s+(.+))?$/i.test(cmd)) {
    const jm = cmd.match(/\b(?:masuk|join)\s+(?:ke\s+)?(?:vc|voice)(?:\s+(.+))?$/i);
    return { action: 'music_join', voiceChannelRef: jm?.[1]?.trim() || null };
  }
  if (/\b(?:volume|vol)\s+(\d{1,3})/i.test(cmd)) {
    const vm = cmd.match(/\b(?:volume|vol)\s+(\d{1,3})/i);
    return { action: 'music_volume', percent: Math.min(150, Math.max(1, Number.parseInt(vm[1], 10))) };
  }
  if (/\b(?:setel|putar|play)\s+(?:lagu|musik|music)?\s*(.+)$/i.test(cmd)) {
    const pm = cmd.match(/\b(?:setel|putar|play)\s+(?:lagu|musik|music)?\s*(.+)$/i);
    let rawQuery = pm?.[1]?.trim() || '';
    let voiceChannelRef = null;
    const vcSuffix = rawQuery.match(/(?:\s+(?:di|ke|in)\s+(?:(?:vc|voice|channel)\s+)?(<#\d{17,20}>)|\s+(?:di|ke|in)\s+(?:vc|voice|voice\s+channel)\s+(.+?))$/i);
    if (vcSuffix) {
      voiceChannelRef = (vcSuffix[1] || vcSuffix[2] || '').trim() || null;
      rawQuery = rawQuery.slice(0, vcSuffix.index).trim();
    }
    if (rawQuery) return { action: 'music_play', query: rawQuery.slice(0, 200), voiceChannelRef };
  }
  if (/\b(?:tts|ngomong\s+di\s+vc|baca(?:in)?\s+di\s+vc)\s+(.+)$/i.test(cmd)) {
    const tm = cmd.match(/\b(?:tts|ngomong\s+di\s+vc|baca(?:in)?\s+di\s+vc)\s+(.+)$/i);
    let text = tm?.[1]?.trim() || '';
    let voiceChannelRef = null;
    const vcSuffix = text.match(/(?:\s+(?:di|ke|in)\s+(?:vc|voice|voice\s+channel)\s+(.+?))$/i);
    if (vcSuffix) {
      voiceChannelRef = vcSuffix[1].trim() || null;
      text = text.slice(0, vcSuffix.index).trim();
    }
    if (text) return { action: 'tts_say', text: text.slice(0, 250), voiceChannelRef };
  }

  // 10. Announce & Say
  if (/\b(?:announce|announcement|pengumuman|umumin|umumkan)\b/i.test(cmd)) {
    const body = cmd
      .replace(/^.*?\b(?:announce|announcement|pengumuman|umumin|umumkan)\b\s*/i, '')
      .replace(/\b(?:di|ke|in)\s+(?:channel|ch)?\s*<#\d{17,20}>/gi, ' ')
      .replace(/<#\d{17,20}>/g, ' ')
      .trim();
    if (body) {
      let title = 'Announcement';
      let content = body;
      if (body.includes('|')) {
        const [t, ...rest] = body.split('|');
        title = (t || 'Announcement').trim().slice(0, 120);
        content = rest.join('|').trim();
      }
      if (content) return { action: 'announce', title, content: content.slice(0, 2000), channelId: firstChannelId };
    }
  }
  if (/\b(?:say|bilang|kirim pesan)\b/i.test(cmd)) {
    const body = cmd
      .replace(/^.*?\b(?:say|bilang|kirim pesan)\b\s*/i, '')
      .replace(/\b(?:di|ke|in)\s+(?:channel|ch)?\s*<#\d{17,20}>/gi, ' ')
      .replace(/<#\d{17,20}>/g, ' ')
      .trim()
      .replace(/^["']|["']$/g, '');
    if (body) return { action: 'say', content: body.slice(0, 1800), channelId: firstChannelId };
  }

  // 11. Purge / Slowmode / Lock / Unlock
  if (/\b(?:purge|clear|hapus pesan|bersihin chat)\b/i.test(cmd) && /\d+/.test(cmd)) {
    const numMatch = cmd.match(/\b(\d{1,3})\b/);
    if (numMatch) {
      return {
        action: 'purge',
        amount: Math.min(100, Math.max(1, Number.parseInt(numMatch[1], 10))),
        channelId: firstChannelId,
        targetUserId,
      };
    }
  }
  if (/\bslowmode\b/i.test(cmd)) {
    const sec = /\b(?:off|mati|matiin|0)\b/i.test(cmd) ? 0 : (parseNaturalDurationSeconds(cmd) || 0);
    return { action: 'slowmode', seconds: Math.min(21600, Math.max(0, sec)), channelId: firstChannelId };
  }
  if (/\b(?:unlock|buka kunci|buka channel)\b/i.test(cmd)) {
    return { action: 'unlock', channelId: firstChannelId, reason: extractReason(cmd) };
  }
  if (/\b(?:lock|kunci|gembok)\b/i.test(cmd)) {
    return { action: 'lock', channelId: firstChannelId, reason: extractReason(cmd) };
  }

  // 12. Moderation (unban ID, warnings, tempban, softban, ban, kick, timeout, untimeout, nick)
  if (/\bunban\b/i.test(cmd)) {
    const idMatch = cmd.match(/\b(\d{17,20})\b/);
    if (idMatch) return { action: 'unban', userId: idMatch[1], reason: extractReason(cmd) };
  }

  if (targetUserId) {
    if (/\b(?:clear|hapus|bersihin|reset)\s+(?:warn|warns|warning|peringatan)\b/i.test(cmd)) {
      return { action: 'warn_clear', targetUserId };
    }
    if (/\b(?:list|cek|lihat|riwayat)\s+(?:warn|warns|warning|peringatan)\b/i.test(cmd)) {
      return { action: 'warn_list', targetUserId };
    }
    if (/\btempban\b/i.test(cmd)) {
      const durationMinutes = parseNaturalDurationMinutes(cmd, { min: 5, max: 43200 }) || 1440;
      return { action: 'tempban', targetUserId, durationMinutes, reason: extractReason(cmd) };
    }
    if (/\bsoftban\b/i.test(cmd)) {
      return { action: 'softban', targetUserId, reason: extractReason(cmd) };
    }
    if (/\b(?:untimeout|unmute|lepas mute|cabut mute|buka mute)\b/i.test(cmd)) {
      return { action: 'untimeout', targetUserId, reason: extractReason(cmd) };
    }
    if (/\b(?:timeout|mute|bungkam)\b/i.test(cmd)) {
      const durationMinutes = parseNaturalDurationMinutes(cmd, { min: 1, max: 40320 }) || 10;
      return { action: 'timeout', targetUserId, durationMinutes, reason: extractReason(cmd) };
    }
    if (/\b(?:warn|peringatin|kasih warn|peringatan)\b/i.test(cmd)) {
      return { action: 'warn', targetUserId, reason: extractReason(cmd) || 'Issued via staff command' };
    }
    if (/\b(?:kick|tendang|keluarin)\b/i.test(cmd)) {
      return { action: 'kick', targetUserId, reason: extractReason(cmd) };
    }
    if (/\bban\b/i.test(cmd)) {
      return { action: 'ban', targetUserId, reason: extractReason(cmd) };
    }
    if (/\b(?:nick|nickname|ganti nama|ubah nama)\b/i.test(cmd)) {
      const m = cmd.match(/\b(?:jadi|to|as|ke)\s+(.+)$/i);
      const nickname = m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 32) : '';
      if (nickname) return { action: 'nick', targetUserId, nickname };
    }
  }

  return null;
}

async function parseStaffOrderWithAi(rawText, message) {
  if (!config.geminiApiKey) return null;
  const guild = message?.guild;
  const botId = message?.client?.user?.id || '';
  const caller = message?.member;
  const callerId = message?.author?.id || '';
  const callerName = caller?.displayName || message?.author?.username || 'unknown';
  const callerVc = caller?.voice?.channel ? `${caller.voice.channel.name}(${caller.voice.channel.id})` : 'none';
  const currentCh = message?.channel ? `${message.channel.name}(${message.channel.id})` : '';
  const repliedUser = message?.mentions?.repliedUser
    ? `${message.mentions.repliedUser.username}(${message.mentions.repliedUser.id})`
    : 'none';

  const voiceTypes = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];
  const vcChannels = guild?.channels?.cache
    ? [...guild.channels.cache.values()].filter((c) => voiceTypes.includes(c.type)).slice(0, 25)
    : [];
  const vcContext = vcChannels.map((c) => {
    const inside = c.members?.size
      ? [...c.members.values()].slice(0, 10).map((m) => `${m.displayName}(${m.id})`).join(', ')
      : '';
    return inside ? `${c.name}(${c.id}) [${inside}]` : `${c.name}(${c.id})`;
  }).join('; ');

  const textChSample = guild?.channels?.cache
    ? [...guild.channels.cache.values()].filter((c) => !voiceTypes.includes(c.type)).slice(0, 30).map((c) => `${c.name}(${c.id})`).join(', ')
    : '';
  const roleSample = guild?.roles?.cache
    ? [...guild.roles.cache.values()].filter((r) => r.id !== guild.id).sort((a, b) => b.position - a.position).slice(0, 25).map((r) => `${r.name}(${r.id},pos=${r.position})`).join(', ')
    : '';

  const systemInstruction = [
    'You are a strict JSON command planner for a Discord bot core staff engine.',
    `Allowed action values: ${SUPPORTED_STAFF_ACTIONS.join(', ')}, unknown.`,
    'You may return EITHER a single action object `{ "action": "...", ... }` OR a multi-step plan `{ "steps": [ { "action": "...", ... }, ... ] }` (max 5 steps).',
    'STRICT RULE: NEVER output placeholder strings like "caller", "self", "me", "here", "user_id", or "channel_id". ALWAYS use exact numeric Discord IDs from the live context below (or exact channel/role name from context).',
    'If the caller refers to themselves ("gua"/"gue"/"aku"/"me"), use the exact Caller numeric ID.',
    'If the caller says "dia"/"orang ini" when replying to a message, use the exact Replied user numeric ID.',
    'If the caller says "ke sini"/"here" for voice_move, use the exact Caller current VC ID.',
    'Supported schemas:',
    '- help: {}',
    '- giveaway_start: { prize, channelId, durationMinutes, winners }',
    '- giveaway_end / giveaway_reroll: { messageId }',
    '- voice_move: { moveAll, targetUserId, targetUserIds[], sourceChannelRef, destChannelRef }',
    '- voice_kick / voice_mute / voice_unmute / voice_deafen / voice_undeafen: { targetUserId, targetUserIds[], reason }',
    '- channel_create: { name, channelType ("text"|"voice"|"category"|"announcement"|"forum"|"stage"), parentRef, clonePermissionsFromRef }',
    '- channel_edit: { channelRef, newName, topic, slowmodeSec, userLimit, parentRef, clonePermissionsFromRef }',
    '- channel_delete: { channelRef }',
    '- role_create: { name, color, hoist, mentionable }',
    '- role_edit: { roleRef, newName, color, hoist, mentionable }',
    '- role_align: { roleRef, anchorRef, position ("above"|"below") }',
    '- role_delete: { roleRef }',
    '- role_add / role_remove: { targetUserId, targetUserIds[], roleId }',
    '- warn / warn_list / warn_clear / kick / ban / softban / untimeout: { targetUserId, reason }',
    '- unban: { userId, reason }',
    '- timeout / tempban: { targetUserId, durationMinutes, reason }',
    '- purge: { amount, channelId, targetUserId }',
    '- slowmode: { seconds, channelId } | lock / unlock: { channelId, reason } | nick: { targetUserId, nickname }',
    '- poll_create: { question, options[], channelId } | announce: { title, content, channelId } | say: { content, channelId }',
    '- logs_set: { category, channelId } | logs_toggle: { category, enabled } | logs_ignore: { channelId }',
    '- chatter_mode: { mode ("tongkrongan"|"santai"|"campur") } | chatter_toggle / chatter_ai_toggle: { enabled }',
    '- prefix_set: { prefix } | tag_set: { name, content } | tag_delete: { name } | reminder_create: { durationMinutes, message }',
    '- music_play: { query, voiceChannelRef } | music_join: { voiceChannelRef } | music_volume: { percent } | music_pause/skip/stop/leave: {} | tts_say: { text, voiceChannelRef }',
    `LIVE CONTEXT:`,
    `- Bot ID (ignore): ${botId}`,
    `- Caller: ${callerName} (ID: ${callerId}) | Caller current VC: ${callerVc}`,
    `- Current text channel: ${currentCh}`,
    `- Replied-to user: ${repliedUser}`,
    `- Indonesian time: 1 hari = 1440m, 1 jam = 60m, 1 minggu = 10080m.`,
    vcContext ? `- Voice channels & connected members: ${vcContext}` : '',
    textChSample ? `- Text/Category channels: ${textChSample}` : '',
    roleSample ? `- Roles (highest first): ${roleSample}` : '',
  ].filter(Boolean).join('\n');

  const payload = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: 'user', parts: [{ text: String(rawText || '').slice(0, 600) }] }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 480,
      responseMimeType: 'application/json',
    },
  };

  try {
    const url = (model) => `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
    let res = await fetch(url(config.geminiModel), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status === 404 && config.geminiModel !== FALLBACK_MODEL) {
      res = await fetch(url(FALLBACK_MODEL), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8_000),
      });
    }
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('').trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw.replace(/^```json\s*|```$/gi, '').trim());
    if (!parsed || typeof parsed !== 'object') return null;

    if (Array.isArray(parsed.steps)) {
      const validSteps = parsed.steps
        .filter((s) => s && typeof s === 'object' && SUPPORTED_STAFF_ACTIONS.includes(s.action))
        .slice(0, 5);
      return validSteps.length > 0 ? { steps: validSteps } : null;
    }

    if (!SUPPORTED_STAFF_ACTIONS.includes(parsed.action)) return null;
    return parsed;
  } catch {
    return null;
  }
}

module.exports = {
  SUPPORTED_STAFF_ACTIONS,
  isExplicitStaffTrigger,
  isSoftStaffTrigger,
  isStaffOrderTrigger,
  isStaffMember,
  normalizeSearchName,
  parseColorHex,
  parseNaturalDurationSeconds,
  parseNaturalDurationMinutes,
  resolveGuildChannel,
  resolveGuildRole,
  resolveGuildMember,
  detectChannelType,
  extractAllTargetUserIds,
  parseStaffOrderLocal,
  parseStaffOrderWithAi,
};
