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

function isStaffOrderTrigger(strippedText) {
  return /\bperintah(?:in|kan)?\b/i.test(String(strippedText || ''));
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
    .replace(/^(?:(?:eh|oi|woi|bro|min|tolong|gua|gue|gw|aku|saya|coba|gas|langsung)\s+)*perintah(?:in|kan)?\s+(?:(?:lu|elu|kamu|bot|anda)\s+)?(?:(?:buat(?!\s+(?:role|channel|ch|vc|voice|kategori|category|forum|stage)\b)|untuk|supaya|agar|tolong|langsung)\s+)?/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAllChannelIds(text) {
  return [...String(text || '').matchAll(/<#(\d{17,20})>/g)].map((m) => m[1]);
}

function extractAllRoleIds(text) {
  return [...String(text || '').matchAll(/<@&(\d{17,20})>/g)].map((m) => m[1]);
}

function extractTargetUserId(rawText, message) {
  const botId = message?.client?.user?.id;
  const matches = [...String(rawText || '').matchAll(/<@!?(\d{17,20})>/g)].map((x) => x[1]);
  return matches.find((id) => id !== botId) || null;
}

function extractReason(text) {
  const m = String(text || '').match(/\b(?:alasan|reason|karena|soal(?:nya)?)\s*[:=-]?\s*(.+)$/i);
  return m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 300) : null;
}

function cleanChannelQuery(name) {
  return String(name || '')
    .replace(/^(?:channel|ch|vc|voice|kategori|category|ruang|room)\s+/i, '')
    .replace(/^["'#]+|["']+$/g, '')
    .trim();
}

function resolveGuildChannel(guild, idOrName, preferredTypes = null) {
  if (!guild?.channels?.cache || !idOrName) return null;
  const raw = String(idOrName).trim();
  const idMatch = raw.match(/<#(\d{17,20})>/) || raw.match(/^(\d{17,20})$/);
  if (idMatch) return guild.channels.cache.get(idMatch[1]) || null;

  const query = cleanChannelQuery(raw).toLowerCase();
  if (!query) return null;
  const pool = [...guild.channels.cache.values()].filter(
    (ch) => !preferredTypes || preferredTypes.includes(ch.type)
  );
  return (
    pool.find((ch) => String(ch.name || '').toLowerCase() === query) ||
    pool.find((ch) => String(ch.name || '').toLowerCase().includes(query)) ||
    null
  );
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
  const targetUserId = extractTargetUserId(original, message);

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

  // 2. Voice move (single member OR move all from VC)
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
    if (targetUserId) {
      const destMatch = cmd.match(/\b(?:ke|to)\s+(?:vc|voice|channel)?\s*(.+)$/i);
      const destRef = channelIds[0] || (destMatch ? destMatch[1].trim() : null);
      if (destRef) {
        return { action: 'voice_move', moveAll: false, targetUserId, destChannelRef: destRef };
      }
    }
  }

  // 3. Voice kick / mute / unmute / deafen / undeafen
  if (targetUserId) {
    if (/\b(?:undeafen|un-deafen|buka deaf|lepas deaf|cabut deaf)\b/i.test(cmd)) {
      return { action: 'voice_undeafen', targetUserId, reason: extractReason(cmd) };
    }
    if (/\b(?:deafen|deaf|tuliin)\b/i.test(cmd)) {
      return { action: 'voice_deafen', targetUserId, reason: extractReason(cmd) };
    }
    if (/\b(?:vc|voice)\b/i.test(cmd) && /\b(?:kick|dc|disconnect|keluarin|usir|tendang)\b/i.test(cmd)) {
      return { action: 'voice_kick', targetUserId, reason: extractReason(cmd) };
    }
    if (/\b(?:vc|voice)\b/i.test(cmd) && /\b(?:unmute|buka mute|lepas mute)\b/i.test(cmd)) {
      return { action: 'voice_unmute', targetUserId, reason: extractReason(cmd) };
    }
    if (/\b(?:vc|voice)\b/i.test(cmd) && /\b(?:mute|bungkam)\b/i.test(cmd)) {
      return { action: 'voice_mute', targetUserId, reason: extractReason(cmd) };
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

    // Add / Remove role from user
    if (targetUserId && roleIds[0]) {
      if (/\b(?:cabut|hapus|remove|lepas|copot)\s+role\b/i.test(cmd)) {
        return { action: 'role_remove', targetUserId, roleId: roleIds[0] };
      }
      if (/\b(?:kasih|tambah|beri|add|give)\s+role\b/i.test(cmd)) {
        return { action: 'role_add', targetUserId, roleId: roleIds[0] };
      }
    }
  }

  // 5. Channel CRUD
  if (/\b(?:buat|bikin|create|tambah)\s+(?:channel|ch|vc|voice|kategori|category|forum|stage)\b/i.test(cmd)) {
    const channelType = detectChannelType(cmd);
    const parentMatch = cmd.match(/\b(?:di\s+kategori|di\s+category|under|dalam\s+kategori)\s+(.+)$/i);
    const name = cmd
      .replace(/^.*?\b(?:buat|bikin|create|tambah)\s+(?:channel|ch|vc|voice|kategori|category|forum|stage)(?:\s+(?:text|voice|vc|suara|baru))?\b\s*/i, '')
      .replace(/\b(?:di\s+kategori|di\s+category|under|dalam\s+kategori)\s+.+$/i, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["'#]+|["']+$/g, '');
    if (name) {
      return {
        action: 'channel_create',
        name: name.slice(0, 95),
        channelType,
        parentRef: parentMatch ? parentMatch[1].trim() : null,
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
  if (/\b(?:volume|vol)\s+(\d{1,3})/i.test(cmd)) {
    const vm = cmd.match(/\b(?:volume|vol)\s+(\d{1,3})/i);
    return { action: 'music_volume', percent: Math.min(150, Math.max(1, Number.parseInt(vm[1], 10))) };
  }
  if (/\b(?:setel|putar|play)\s+(?:lagu|musik|music)?\s*(.+)$/i.test(cmd)) {
    const pm = cmd.match(/\b(?:setel|putar|play)\s+(?:lagu|musik|music)?\s*(.+)$/i);
    if (pm?.[1]) return { action: 'music_play', query: pm[1].trim().slice(0, 200) };
  }
  if (/\b(?:tts|ngomong\s+di\s+vc|baca(?:in)?\s+di\s+vc)\s+(.+)$/i.test(cmd)) {
    const tm = cmd.match(/\b(?:tts|ngomong\s+di\s+vc|baca(?:in)?\s+di\s+vc)\s+(.+)$/i);
    if (tm?.[1]) return { action: 'tts_say', text: tm[1].trim().slice(0, 250) };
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
  const chSample = guild?.channels?.cache
    ? [...guild.channels.cache.values()].slice(0, 30).map((c) => `${c.name}(${c.id})`).join(', ')
    : '';
  const roleSample = guild?.roles?.cache
    ? [...guild.roles.cache.values()].filter((r) => r.id !== guild.id).slice(0, 20).map((r) => `${r.name}(${r.id})`).join(', ')
    : '';

  const systemInstruction = [
    'You are a strict JSON command planner for a Discord bot core staff engine.',
    `Allowed action values: ${SUPPORTED_STAFF_ACTIONS.join(', ')}, unknown.`,
    'Return ONLY a valid JSON object matching the needed parameters:',
    '- help: {}',
    '- giveaway_start: { prize, channelId, durationMinutes, winners }',
    '- giveaway_end / giveaway_reroll: { messageId }',
    '- voice_move: { moveAll, targetUserId, sourceChannelRef, destChannelRef }',
    '- voice_kick / voice_mute / voice_unmute / voice_deafen / voice_undeafen: { targetUserId, reason }',
    '- channel_create: { name, channelType ("text"|"voice"|"category"|"announcement"|"forum"|"stage"), parentRef }',
    '- channel_edit: { channelRef, newName, topic, slowmodeSec, userLimit, parentRef }',
    '- channel_delete: { channelRef }',
    '- role_create: { name, color, hoist, mentionable }',
    '- role_edit: { roleRef, newName, color, hoist, mentionable }',
    '- role_align: { roleRef, anchorRef, position ("above"|"below") }',
    '- role_delete: { roleRef }',
    '- role_add / role_remove: { targetUserId, roleId }',
    '- warn / warn_list / warn_clear / kick / ban / softban / untimeout: { targetUserId, reason }',
    '- unban: { userId, reason }',
    '- timeout / tempban: { targetUserId, durationMinutes, reason }',
    '- purge: { amount, channelId, targetUserId }',
    '- slowmode: { seconds, channelId } | lock / unlock: { channelId, reason } | nick: { targetUserId, nickname }',
    '- poll_create: { question, options[], channelId } | announce: { title, content, channelId } | say: { content, channelId }',
    '- logs_set: { category, channelId } | logs_toggle: { category, enabled } | logs_ignore: { channelId }',
    '- chatter_mode: { mode ("tongkrongan"|"santai"|"campur") } | chatter_toggle / chatter_ai_toggle: { enabled }',
    '- prefix_set: { prefix } | tag_set: { name, content } | tag_delete: { name } | reminder_create: { durationMinutes, message }',
    '- music_play: { query } | music_volume: { percent } | music_pause/skip/stop/join/leave: {} | tts_say: { text }',
    `Ignore bot mention ID ${botId}. Default channelId: ${message?.channel?.id || ''}.`,
    `Indonesian time: 1 hari = 1440m, 1 jam = 60m, 1 minggu = 10080m.`,
    chSample ? `Guild channels: ${chSample}` : '',
    roleSample ? `Guild roles: ${roleSample}` : '',
  ].filter(Boolean).join('\n');

  const payload = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: 'user', parts: [{ text: String(rawText || '').slice(0, 600) }] }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 320,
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
    if (!parsed || typeof parsed !== 'object' || !SUPPORTED_STAFF_ACTIONS.includes(parsed.action)) return null;
    return parsed;
  } catch {
    return null;
  }
}

module.exports = {
  SUPPORTED_STAFF_ACTIONS,
  isStaffOrderTrigger,
  isStaffMember,
  parseColorHex,
  parseNaturalDurationSeconds,
  parseNaturalDurationMinutes,
  resolveGuildChannel,
  resolveGuildRole,
  detectChannelType,
  parseStaffOrderLocal,
  parseStaffOrderWithAi,
};
