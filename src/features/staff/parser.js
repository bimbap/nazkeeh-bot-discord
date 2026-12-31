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
  'voice_move', 'voice_kick', 'voice_mute', 'voice_unmute', 'voice_deafen', 'voice_undeafen', 'voice_mute_all', 'voice_unmute_all',
  // Channel Management
  'channel_create', 'channel_edit', 'channel_delete', 'channel_clone', 'channel_nuke', 'category_clone', 'levelup_channel_set', 'holiday_channel_set',
  // Role Management & Alignment
  'role_create', 'role_edit', 'role_align', 'role_delete', 'role_add', 'role_remove',
  // Full Moderation
  'warn', 'warn_list', 'warn_clear',
  'timeout', 'untimeout',
  'kick', 'ban', 'unban', 'softban', 'tempban',
  'purge', 'slowmode', 'lock', 'unlock', 'nick', 'xp_adjust', 'xp_boost', 'daily_reset',
  // Core Bot & Community
  'poll_create', 'announce', 'say',
  'logs_set', 'logs_toggle', 'logs_ignore', 'logs_status', 'logs_test', 'logs_case', 'logs_cases', 'logs_reason',
  'chatter_mode', 'chatter_toggle', 'chatter_ai_toggle',
  'prefix_set', 'tag_set', 'tag_delete', 'reminder_create',
  'music_search', 'music_play', 'music_replay', 'music_previous', 'music_autoplay', 'music_lyrics', 'music_pause', 'music_skip', 'music_stop', 'music_volume', 'music_join', 'music_leave',
  'music_shuffle', 'music_loop', 'music_queue',
  'tts_say',
  // Games, Fun & Info
  'game_play', 'game_stats', 'game_leaderboard',
  'fun_8ball', 'fun_flip', 'fun_color',
  'snipe', 'server_info', 'user_info',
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
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{FE30}-\u{FE4F}]/gu, ' ')
    .replace(/[「」『』【】[\]()（）{}<>〈〉《》|│┃•·︶︵━─═★☆✦✧୨୧]/g, ' ')
    .replace(/[!?.~_#`"'*,:;+=/\\^-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  const s = String(a || '');
  const t = String(b || '');
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = Array.from({ length: n + 1 }, (_, i) => i);
  const curr = new Array(n + 1);
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j += 1) prev[j] = curr[j];
  }
  return prev[n];
}

function findFuzzyMatch(pool, query, getName) {
  const exact = pool.find((item) => normalizeSearchName(getName(item)) === query);
  if (exact) return exact;
  const prefix = pool.find((item) => normalizeSearchName(getName(item)).startsWith(query));
  if (prefix) return prefix;
  const partial = pool.find((item) => normalizeSearchName(getName(item)).includes(query));
  if (partial) return partial;
  if (query.length >= 4) {
    const maxDist = Math.min(2, Math.ceil(query.length * 0.25));
    let best = null;
    let bestDist = maxDist + 1;
    for (const item of pool) {
      const norm = normalizeSearchName(getName(item));
      if (!norm) continue;
      const dist = levenshtein(query, norm);
      if (dist <= maxDist && dist < bestDist) {
        best = item;
        bestDist = dist;
      }
    }
    if (best) return best;
  }
  return null;
}

function hasStaffActionHint(text) {
  const str = String(text || '');
  if (/<#\d{17,20}>|<@!?\d{17,20}>|<@&\d{17,20}>/.test(str)) return true;
  return /\b(?:buat|bikin|create|tambah|hapus|delete|edit|ubah|ganti|rename|clone|nuke|duplikat|salin|level[\s-]*up|levelup|hari\s+besar|holidays?|libur|xp|boost|daily|streak(?:nya|s)?|reset(?:in)?|pindah|tarik|geser|seret|move|align|atur|urut|kick|ban|tempban|softban|unban|timeout|untimeout|mute|unmute|deaf|undeaf|warn|peringat|purge|clear|bersihin|lock|unlock|kunci|slowmode|nick|role|channel|ch\b|kategori|category|vc|voice|giveaway|poll|voting|announce|pengumuman|umumin|say|bilang|log|logs|logger|nyalain|hidupin|aktifin|matiin|matikan|nonaktifin|voice\s*media|stream|kamera|camera|chatter|prefix|tag|remind|ingetin|musik|music|lagu|cari|cariin|search|setel|putar|play|replay|restart|sebelumnya|tadi|prev|previous|back|lanjutin|autoplay|lirik|lyrics|skip|next|pause|resume|jeda|stop|berhenti|keluar|cabut|minggat|leave|dc|disconnect|vol|volume|shuffle|acak|loop|ulang|queue|antrean|tts|ngomong|baca|game|trivia|hangman|scramble|wyr|would you rather|tictactoe|ttt|connect4|c4|minesweeper|tebak|true\s*false|\btf\b|8ball|eightball|flip|coinflip|koin|color|warna|snipe|editsnipe|server\s*info|user\s*info|member\s*count|list|help|menu|bantuan)\b/i.test(str);
}

function isAiActionPlausible(action, rawText) {
  const t = String(rawText || '');
  if (!action || action === 'unknown') return false;
  if (!SUPPORTED_STAFF_ACTIONS.includes(action)) return false;
  if (['chatter_ai_toggle', 'chatter_toggle', 'chatter_mode'].includes(action)) {
    return /\b(?:chatter|ngobrol|ai\b|mode|santai|campur|tongkrongan|persona)\b/i.test(t);
  }
  if (action === 'prefix_set') return /\bprefix\b/i.test(t);
  if (['logs_set', 'logs_toggle', 'logs_ignore'].includes(action)) return /\b(?:log|logs|logger|voice[\s_-]*media|stream|streaming|go\s*live|cam|camera|kamera)\b/i.test(t);
  if (['logs_case', 'logs_cases', 'logs_reason'].includes(action)) return /\b(?:case|cases|kasus)\b/i.test(t);
  if (['ban', 'tempban', 'softban', 'unban'].includes(action)) return /\b(?:ban|tempban|softban|unban)\b/i.test(t);
  if (['channel_delete', 'role_delete'].includes(action)) return /\b(?:hapus|delete|buang)\b/i.test(t);
  if (action === 'xp_boost') return /\b(?:boost|double|event|multiplier|\d+x|xp)\b/i.test(t);
  if (action === 'daily_reset') return /\b(?:daily|streak)\b/i.test(t);
  if (action === 'xp_adjust') return /\b(?:xp|level|lvl)\b/i.test(t);
  if (action === 'help') return /\b(?:help|list|bantuan|menu|daftar|apa\s+aja|bisa\s+apa|commands?)\b/i.test(t);
  return true;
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
  return findFuzzyMatch(pool, query, (ch) => ch.name);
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

  const query = normalizeSearchName(raw.replace(/^role\s+/i, '').replace(/^[@"'`]+|["'`]+$/g, '').trim());
  if (!query) return null;
  const pool = [...guild.roles.cache.values()].filter((r) => r.id !== guild.id);
  return findFuzzyMatch(pool, query, (r) => r.name);
}

function detectChannelType(text) {
  const cleaned = String(text || '')
    .replace(/\b(?:di\s+(?:kategori|category)|under|dalam\s+kategori|di\s+bawah\s+kategori)\b.*$/i, ' ')
    .replace(/(?:\bdengan\s+)?\b(?:akses|izin|perm|permissions?)\b.*$/i, ' ')
    .trim();
  const headMatch = cleaned.match(/\b(?:buat|bikin|create|tambah)\s+([a-z]+(?:\s+[a-z]+){0,2})/i);
  const head = (headMatch ? headMatch[1] : cleaned).toLowerCase();
  if (/^(?:kategori|category)\b/.test(head)) return ChannelType.GuildCategory;
  if (/\b(?:voice|vc|suara)\b/.test(head)) return ChannelType.GuildVoice;
  if (/\b(?:announcement|pengumuman|news)\b/.test(head)) return ChannelType.GuildAnnouncement;
  if (/\b(?:stage|panggung)\b/.test(head)) return ChannelType.GuildStageVoice;
  if (/\b(?:forum)\b/.test(head)) return ChannelType.GuildForum;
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
      .replace(/\b(?:di\s*sini|disini|here|di\s+channel\s+ini)\b/gi, ' ')
      .replace(/\b(?:dengan|selama|for|with)?\s*(?:berdurasi|durasi(?:nya)?|waktu|duration)\s*(?:selama|for)?\s*\d+\s*(?:minggu|week|weeks|wk|w|hari|day|days|d|jam|hour|hours|hr|hrs|h|menit|min|mins|minute|minutes|m|detik|sec|secs|second|seconds|s)\b/gi, ' ')
      .replace(/\b(?:dengan|selama|for|with)?\s*\d+\s*(?:minggu|week|weeks|wk|w|hari|day|days|d|jam|hour|hours|hr|hrs|h|menit|min|mins|minute|minutes|m|detik|sec|secs|second|seconds|s)\b/gi, ' ')
      .replace(/\b(?:untuk|dengan|for|with)?\s*\d{1,2}\s*(?:pemenang|winner|winners)\b/gi, ' ')
      .replace(/\b(?:dengan\s+nama|bernama|namanya|nama|judul(?:nya)?|hadiah|berhadiah|prize)\s*[:=-]?\s*/gi, ' ')
      .replace(/\b(?:selama|dengan|berdurasi|durasi|duration)\s*$/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!prize) return null;
    return { action: 'giveaway_start', prize: prize.slice(0, 200), channelId: firstChannelId, durationMinutes, winners };
  }

  // 2. Voice mute/unmute ALL in VC
  if (/\b(?:unmute|buka mute)\s+(?:semua|all)\b/i.test(cmd)) {
    const src = channelIds[0] || (cmd.match(/\b(?:di|in)\s+(?:vc|voice|channel)?\s*(.+)$/i)?.[1]?.trim() || null);
    return { action: 'voice_unmute_all', sourceChannelRef: src };
  }
  if (/\b(?:mute|bungkam)\s+(?:semua|all)\b/i.test(cmd)) {
    const src = channelIds[0] || (cmd.match(/\b(?:di|in)\s+(?:vc|voice|channel)?\s*(.+)$/i)?.[1]?.trim() || null);
    return { action: 'voice_mute_all', sourceChannelRef: src };
  }

  // 2b. Voice move (single member, self/replied/plain-name, multi-user, OR move all from VC)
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

  // 5. Channel & Category CRUD / Clone
  if (/\b(?:clone|duplikat|salin)\s+(?:kategori|category)\b/i.test(cmd)) {
    const m = cmd.match(/\b(?:clone|duplikat|salin)\s+(?:kategori|category)\s+(.+?)(?:\s+(?:jadi|nama|namanya|as|to)\s+(.+))?$/i);
    let categoryRef = (m?.[1] || '')
      .replace(/\b(?:full|lengkap|dengan|beserta|se[- ]?channel(?:\s+channel)?|dan\s+isinya|perms?(?:nya)?|permissions?(?:nya)?|akses(?:nya)?|izin(?:nya)?|semua\s+channel)\b.*$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["'#]+|["']+$/g, '');
    const newName = m?.[2]
      ?.replace(/\b(?:full|lengkap|beserta|se[- ]?channel(?:\s+channel)?|dan\s+isinya|perms?(?:nya)?|permissions?(?:nya)?)\b.*$/i, '')
      .replace(/^["'#]+|["']+$/g, '')
      .trim()
      .slice(0, 95) || null;
    if (categoryRef) return { action: 'category_clone', categoryRef, newName };
  }
  if (/\bnuke\b|\bbersih(?:in|kan)\s+total\s+(?:channel|ch)\b/i.test(cmd)) {
    const channelRef = channelIds[0] || message?.channel?.id;
    const reasonMatch = cmd.match(/\b(?:alasan|reason)\s+(.+)$/i);
    return { action: 'channel_nuke', channelRef, reason: reasonMatch?.[1]?.trim() || 'Channel nuke' };
  }
  if (/\b(?:boost\s+xp|xp\s+boost|event\s+(?:boost\s+)?xp|double\s+xp)\b/i.test(cmd)) {
    if (/\b(?:matikan|matiin|nonaktif(?:in|kan)?|stop|off|hapus|end)\b/i.test(cmd)) {
      return { action: 'xp_boost', mode: 'stop' };
    }
    if (/\b(?:cek|status|info|lihat|show)\b/i.test(cmd) && !/\b(?:aktif|nyala|mulai|start|set)\b/i.test(cmd)) {
      return { action: 'xp_boost', mode: 'status' };
    }
    const multMatch = cmd.match(/\b([1-5](?:[.,]\d+)?)\s*x\b/i);
    const multiplier = multMatch ? Math.min(5, Math.max(1.5, Number.parseFloat(multMatch[1].replace(',', '.')))) : 2;
    const durationMinutes = parseNaturalDurationMinutes(cmd, { min: 5, max: 10080 }) || 60;
    const labelMatch = cmd.match(/\b(?:label|nama|event)\s+["']?([^"'#]+?)["']?$/i);
    return {
      action: 'xp_boost',
      mode: 'start',
      multiplier,
      durationMinutes,
      label: labelMatch?.[1]?.trim().slice(0, 80) || null,
      channelId: channelIds[0] || null,
    };
  }
  if (/\b(?:reset(?:in)?|ulang(?:in)?|hapus)\s+(?:streak\s+)?daily\b|\bdaily\s+reset\b/i.test(cmd)) {
    const stripped = cmd.replace(/<@!?\d{17,20}>/g, ' ').replace(/<#\d{17,20}>/g, ' ');
    const targetUserRef = !targetUserId && /\b(?:gua|gue|gw|aku|saya|me|self|diri\s+sendiri)\b/i.test(stripped)
      ? 'self'
      : null;
    const reasonMatch = cmd.match(/\b(?:alasan|reason)\s+(.+)$/i);
    return {
      action: 'daily_reset',
      targetUserId: targetUserId || null,
      targetUserRef,
      resetStreak: /\bstreak(?:nya|s)?\b/i.test(cmd),
      reason: reasonMatch?.[1]?.trim() || 'Moderator daily reset',
    };
  }
  if (/\b(?:tambah(?:in|kan)?|add|kasih|beri|kurang(?:in|i)?|potong|remove|set|ubah|reset|hapus)\s+(?:\d{1,8}\s+)?xp\b|\bxp\s+(?:add|remove|set|reset)\b/i.test(cmd)) {
    let mode = 'add';
    if (/\b(?:kurang(?:in|i)?|potong|remove)\b/i.test(cmd)) mode = 'remove';
    else if (/\b(?:reset|hapus)\b/i.test(cmd)) mode = 'reset';
    else if (/\b(?:set|ubah)\b/i.test(cmd)) mode = 'set';
    const strippedNums = cmd.replace(/<@!?\d{17,20}>/g, ' ').replace(/<#\d{17,20}>/g, ' ');
    const amtMatch = strippedNums.match(/\b(\d{1,8})\b/);
    const amount = mode === 'reset' ? 0 : (amtMatch ? Number.parseInt(amtMatch[1], 10) : 0);
    const reasonMatch = cmd.match(/\b(?:alasan|reason)\s+(.+)$/i);
    const targetUserRef = !targetUserId && /\b(?:gua|gue|gw|aku|saya|me|self|diri\s+sendiri)\b/i.test(strippedNums)
      ? 'self'
      : null;
    return {
      action: 'xp_adjust',
      mode,
      targetUserId: targetUserId || null,
      targetUserRef,
      amount,
      reason: reasonMatch?.[1]?.trim() || 'Moderator XP adjustment',
    };
  }
  if (/\b(?:hari\s+besar|holidays?)\b/i.test(cmd)) {
    const disable = /\b(?:matikan|matiin|nonaktif(?:in|kan)?|disable|reset|off)\b/i.test(cmd);
    if (disable) return { action: 'holiday_channel_set', enabled: false, channelId: null };
    let pingEveryone;
    if (/\b(?:tanpa|no|off|matikan)\s+(?:ping\s+)?@?everyone\b/i.test(cmd)) {
      pingEveryone = false;
    } else if (/\b(?:ping|pake|pakai|dengan|with)\s+@?everyone\b/i.test(cmd)) {
      pingEveryone = true;
    }
    return { action: 'holiday_channel_set', enabled: true, channelId: channelIds[0] || message?.channel?.id, pingEveryone };
  }
  if (/\b(?:level[\s-]*up|lvl[\s-]*up)\b/i.test(cmd)) {
    const disable = /\b(?:matikan|matiin|nonaktif(?:in|kan)?|disable|reset|off)\b/i.test(cmd);
    if (disable) return { action: 'levelup_channel_set', enabled: false, channelId: null };
    return { action: 'levelup_channel_set', enabled: true, channelId: channelIds[0] || message?.channel?.id };
  }
  if (/\b(?:clone|duplikat|salin)\s+(?:channel|ch|vc)\b/i.test(cmd)) {
    const m = cmd.match(/\b(?:clone|duplikat|salin)\s+(?:channel|ch|vc)\s+(.+?)(?:\s+(?:jadi|nama|namanya)\s+(.+))?$/i);
    const sourceRef = channelIds[0] || m?.[1]?.trim() || message?.channel?.id;
    const newName = m?.[2]?.replace(/^["'#]+|["']+$/g, '').trim().slice(0, 95) || null;
    if (sourceRef) return { action: 'channel_clone', channelRef: sourceRef, newName };
  }
  if (/\b(?:buat|bikin|create|tambah)\s+(?:channel|ch|vc|voice|kategori|category|forum|stage)\b/i.test(cmd)) {
    const channelType = detectChannelType(cmd);
    const cloneClauseRe = /(?:\bdengan\s+)?\b(?:akses|izin|perm|permissions?)\s+(?:(?:channel|ch)\s+)?(?:yang\s+)?(?:sama\s+)?(?:kaya|kayak|seperti|dari|like|from)\s+(.+?)(?=\s+(?:di\s+(?:kategori|category)|under|dalam\s+kategori|di\s+bawah\s+kategori)\b|$)|\bcopy\s+(?:akses|izin|perm|permissions?)\s+(?:dari|from)\s+(.+?)(?=\s+(?:di\s+(?:kategori|category)|under|dalam\s+kategori|di\s+bawah\s+kategori)\b|$)/i;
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

  // 7. Logs route / toggle / ignore / status / test / mod cases
  if (/\b(?:ubah|edit|ganti|update)\s+(?:alasan|reason)\s+case\s*#?(\d+)\s+(?:jadi|to|:|=)?\s*(.+)$/i.test(cmd)) {
    const rm = cmd.match(/\b(?:ubah|edit|ganti|update)\s+(?:alasan|reason)\s+case\s*#?(\d+)\s+(?:jadi|to|:|=)?\s*(.+)$/i);
    if (rm) return { action: 'logs_reason', caseNumber: Number.parseInt(rm[1], 10), reason: rm[2].trim().slice(0, 500) };
  }
  if (/\b(?:cek|lihat|list|daftar|riwayat)\s+(?:mod\s+)?cases\b/i.test(cmd)) {
    return { action: 'logs_cases', targetUserId: targetUserId || null };
  }
  if (/\b(?:cek|lihat|info|show)\s+case\s*#?(\d+)\b/i.test(cmd)) {
    const cm = cmd.match(/\b(?:cek|lihat|info|show)\s+case\s*#?(\d+)\b/i);
    if (cm) return { action: 'logs_case', caseNumber: Number.parseInt(cm[1], 10) };
  }
  if (/\b(?:log|logs|logger|voice[\s_-]*media|go\s*live)\b/i.test(cmd)) {
    const catText = cmd
      .replace(/\b(?:di|ke|in)\s+(?:channel|ch)\s+<#\d{17,20}>/gi, ' ')
      .replace(/<#\d{17,20}>/g, ' ');
    const parseLogCategory = (txt) => {
      if (/\b(?:voice[\s_-]*media|stream|streaming|go\s*live|camera|kamera|cam)\b/i.test(txt)) return 'voice_media';
      if (/\b(?:all|semua|default|fallback)\b/i.test(txt)) return 'all';
      if (/\b(?:pesan|message|messages|edit|delete)\b/i.test(txt)) return 'message';
      if (/\b(?:mod|moderasi|moderation|ban|kick|mute|honeypot)\b/i.test(txt)) return 'mod';
      if (/\b(?:member|members|join|leave|role|nick)\b/i.test(txt)) return 'member';
      if (/\b(?:voice|vc)\b/i.test(txt)) return 'voice';
      if (/\b(?:server|invite|guild)\b/i.test(txt)) return 'server';
      return 'all';
    };

    if (/\b(?:status|cek|lihat|show)\b/i.test(catText)) {
      return { action: 'logs_status' };
    }
    if (/\b(?:test|tes|coba)\b/i.test(catText)) {
      return { action: 'logs_test', category: parseLogCategory(catText) };
    }
    if (/\b(?:ignore|abaikan)\b/i.test(catText) && (channelIds[0] || /\b(?:sini|here|channel\s+ini)\b/i.test(catText))) {
      return { action: 'logs_ignore', channelId: channelIds[0] || message?.channel?.id || null };
    }
    if (/\b(?:matikan|matiin|nonaktifkan|nonaktifin|disable|off|nyalakan|nyalain|hidupin|aktifkan|aktifin|enable|on)\b/i.test(catText)) {
      const enabled = /\b(?:nyalakan|nyalain|hidupin|aktifkan|aktifin|enable|on)\b/i.test(catText)
        && !/\b(?:matikan|matiin|nonaktifkan|nonaktifin|disable|off)\b/i.test(catText);
      const category = parseLogCategory(catText);
      if (category !== 'all') return { action: 'logs_toggle', category, enabled };
    }
    const targetChId = channelIds[0] || (/\b(?:sini|here|channel\s+ini)\b/i.test(cmd) ? message?.channel?.id || null : null);
    if (targetChId) {
      return { action: 'logs_set', category: parseLogCategory(catText), channelId: targetChId };
    }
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

  // 9. High-precedence content commands (must run BEFORE games/fun/music keywords so titles don't collide)
  if (/\b(?:setel|putar|play|ulang(?:in)?|replay)\s+(?:ulang\s+|lagi\s+)?(?:lagu|musik|music|track)?\s*(?:yang\s+)?(?:sebelumnya|tadi|terakhir|kemarin|prev(?:ious)?)\b|\b(?:lagu|musik)\s+(?:sebelumnya|tadi)\b|\b(?:prev|previous|back)\s*(?:lagu|musik|track)?\s*(?:#|ke-?|nomor\s*)?(\d+)?\b/i.test(cmd)) {
    const numMatch = cmd.match(/(?:#|ke-?|nomor\s*|\bprev(?:ious)?\s+|\bback\s+)(\d{1,2})\b/i);
    const index = Math.min(10, Math.max(1, Number.parseInt(numMatch?.[1] || '1', 10) || 1));
    return { action: 'music_previous', index };
  }
  if (/\b(?:setel|putar|play)\s+(?:ulang|lagi)\s*(?:lagu(?:nya)?|musik(?:nya)?|music)?\s*(?:ini|dari\s+awal)?\s*$|^\s*(?:replay|restart|ulang(?:in)?\s+(?:lagu(?:nya)?|musik(?:nya)?|dari\s+awal)|putar\s+lagi|setel\s+lagi|lanjut(?:in)?\s+(?:lagu(?:nya)?|musik(?:nya)?))\s*$/i.test(cmd)) {
    return { action: 'music_replay' };
  }
  if (/\bautoplay\b/i.test(cmd)) {
    let enabled = null;
    if (/\b(?:on|nyala(?:in|kan)?|aktif(?:in|kan)?|hidup(?:in|kan)?|enable)\b/i.test(cmd)) enabled = true;
    else if (/\b(?:off|mati(?:in|kan)?|nonaktif(?:in|kan)?|disable)\b/i.test(cmd)) enabled = false;
    return { action: 'music_autoplay', enabled };
  }
  if (/\b(?:lirik|lyrics)\b/i.test(cmd)) {
    const lm = cmd.match(/\b(?:lirik|lyrics)\b(?:\s+(?:lagu\s+)?(.+))?$/i);
    const query = (lm?.[1] || '').trim() || null;
    return { action: 'music_lyrics', query: query ? query.slice(0, 150) : null };
  }
  if (/\b(?:cari(?:in)?|search)\s+(?:dulu\s+)?(?:lagu|musik|music|track)\s+(.+)$/i.test(cmd) || /\b(?:cari(?:in)?|search)\s+(?:lagu|musik|music|track)?\s*(.+?)\s+(?:dulu|dl)\b/i.test(cmd)) {
    const sm =
      cmd.match(/\b(?:cari(?:in)?|search)\s+(?:dulu\s+)?(?:lagu|musik|music|track)\s+(.+)$/i) ||
      cmd.match(/\b(?:cari(?:in)?|search)\s+(?:lagu|musik|music|track)?\s*(.+?)\s+(?:dulu|dl)\b/i);
    let rawQuery = (sm?.[1] || '').trim();
    let voiceChannelRef = null;
    const vcSuffix = rawQuery.match(/(?:\s+(?:di|ke|in)\s+(?:(?:vc|voice|channel)\s+)?(<#\d{17,20}>)|\s+(?:di|ke|in)\s+(?:vc|voice|voice\s+channel)\s+(.+?))$/i);
    if (vcSuffix) {
      voiceChannelRef = (vcSuffix[1] || vcSuffix[2] || '').trim() || null;
      rawQuery = rawQuery.slice(0, vcSuffix.index).trim();
    }
    rawQuery = rawQuery.replace(/\s+(?:dulu|dl|dong|pls|please)$/i, '').trim();
    if (rawQuery) return { action: 'music_search', query: rawQuery.slice(0, 200), voiceChannelRef };
  }
  if (/\b(?:setel|putar|play)\s+(?:lagu|musik|music)?\s*(.+)$/i.test(cmd)) {
    const directPlay = /\blangsung\s+(?:setel|putar|play)\b|\bplay\s+now\b/i.test(cmd);
    const pm = cmd.match(/\b(?:setel|putar|play)\s+(?:lagu|musik|music)?\s*(.+)$/i);
    let rawQuery = pm?.[1]?.trim() || '';
    let voiceChannelRef = null;
    const vcSuffix = rawQuery.match(/(?:\s+(?:di|ke|in)\s+(?:(?:vc|voice|channel)\s+)?(<#\d{17,20}>)|\s+(?:di|ke|in)\s+(?:vc|voice|voice\s+channel)\s+(.+?))$/i);
    if (vcSuffix) {
      voiceChannelRef = (vcSuffix[1] || vcSuffix[2] || '').trim() || null;
      rawQuery = rawQuery.slice(0, vcSuffix.index).trim();
    }
    if (rawQuery) return { action: 'music_play', query: rawQuery.slice(0, 200), voiceChannelRef, directPlay };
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

  // 9b. Games, Fun, Snipe & Info
  if (/\b(?:stats?|statistik)\s+game\b|\bgame\s+(?:stats?|statistik)\b/i.test(cmd)) {
    return { action: 'game_stats', targetUserId: targetUserId || null };
  }
  if (/\b(?:lb|leaderboard|peringkat|top)\s+game\b|\bgame\s+(?:lb|leaderboard|top)\b/i.test(cmd)) {
    return { action: 'game_leaderboard', filter: 'all' };
  }
  if (/\btrivia\b/i.test(cmd)) {
    const catMatch = cmd.match(/\btrivia\s+(?:kategori\s+)?(general|science|tech|history|geo|geography|pop|anime|gaming)\b/i);
    return { action: 'game_play', game: 'trivia', category: catMatch?.[1]?.toLowerCase() || 'all' };
  }
  if (/\b(?:true\s*false|benar\s*salah|\btf\b)\b/i.test(cmd)) return { action: 'game_play', game: 'tf' };
  if (/\b(?:scramble|acak\s+kata)\b/i.test(cmd)) return { action: 'game_play', game: 'scramble' };
  if (/\bhangman\b/i.test(cmd)) return { action: 'game_play', game: 'hangman' };
  if (/\b(?:guess|tebak\s+angka)\b/i.test(cmd)) return { action: 'game_play', game: 'guess' };
  if (/\b(?:wyr|would\s+you\s+rather)\b/i.test(cmd)) return { action: 'game_play', game: 'wyr' };
  if (/\b(?:tictactoe|tic\s*tac\s*toe|\bttt\b)\b/i.test(cmd)) {
    return { action: 'game_play', game: 'tictactoe', opponentUserId: targetUserId || null };
  }
  if (/\b(?:connect\s*4|\bc4\b)\b/i.test(cmd)) {
    return { action: 'game_play', game: 'connect4', opponentUserId: targetUserId || null };
  }
  if (/\b(?:minesweeper|\bms\b)\b/i.test(cmd)) {
    const m = cmd.match(/\b([3-7])\b/);
    return { action: 'game_play', game: 'minesweeper', mines: m ? Number.parseInt(m[1], 10) : 4 };
  }
  if (/\b(?:8ball|eightball|ramal(?:in)?)\s+(.+)$/i.test(cmd)) {
    const bm = cmd.match(/\b(?:8ball|eightball|ramal(?:in)?)\s+(.+)$/i);
    return { action: 'fun_8ball', question: bm[1].trim().slice(0, 200) };
  }
  if (/\b(?:flip|coinflip|lempar\s+koin|koin)\b/i.test(cmd)) return { action: 'fun_flip' };
  if (!/\brole\b/i.test(cmd) && /\b(?:color|warna)\s+(#?[0-9a-f]{6})\b/i.test(cmd)) {
    const cm = cmd.match(/\b(?:color|warna)\s+(#?[0-9a-f]{6})\b/i);
    return { action: 'fun_color', hex: cm[1] };
  }
  if (/\b(?:editsnipe|edit\s+snipe|snipe\s+edit)\b/i.test(cmd)) return { action: 'snipe', type: 'edited' };
  if (/\bsnipe\b/i.test(cmd)) return { action: 'snipe', type: 'deleted' };
  if (/\b(?:server\s+info|info\s+server|member\s*count|jumlah\s+member)\b/i.test(cmd)) return { action: 'server_info' };
  if (/\b(?:user\s+info|info\s+(?:user|member)|cek\s+(?:user|member|profil))\b/i.test(cmd)) {
    return { action: 'user_info', targetUserId: targetUserId || null, targetUserRef: targetUserId ? null : 'self' };
  }

  // 9b. Music / TTS quick commands
  if (/\b(?:shuffle|acak)\s*(?:lagu|musik|music|queue|antrean)?\b/i.test(cmd)) return { action: 'music_shuffle' };
  if (/\b(?:loop|ulang)\b/i.test(cmd)) {
    const lm = cmd.match(/\b(?:loop|ulang)\s+(?:mode\s+)?(off|mati|track|satu|queue|antrean|semua)\b/i);
    const raw = (lm?.[1] || 'track').toLowerCase();
    const mode = ['off', 'mati'].includes(raw) ? 'off' : ['queue', 'antrean', 'semua'].includes(raw) ? 'queue' : 'track';
    return { action: 'music_loop', mode };
  }
  if (/\b(?:queue|antrean|now\s*playing|np|lagi\s+main\s+apa|lagu\s+sekarang)\b/i.test(cmd)) return { action: 'music_queue' };
  if (/\b(?:skip|next)\s*(?:lagu|music|musik|track)?\b/i.test(cmd)) return { action: 'music_skip' };
  if (/\b(?:pause|resume|jeda)\s*(?:lagu|music|musik)?\b/i.test(cmd)) return { action: 'music_pause' };
  if (/\b(?:stop|berhenti|henti(?:in|kan)?|mati(?:in|kan))\s*(?:lagu(?:nya)?|music(?:nya)?|musik(?:nya)?|semua(?:nya)?)?(?:\s+(?:dan|&|terus|lalu)\s+(?:keluar|leave|dc|cabut))?\b/i.test(cmd) && !/\b(?:log|logs|logger|chatter|ai|voice\s*media|autoplay|level[\s-]*up|lvl[\s-]*up)\b/i.test(cmd)) {
    return { action: 'music_stop' };
  }
  if (/\b(?:keluar|cabut|leave|dc|disconnect)\b(?:\s+(?:dari\s+)?(?:vc|voice|channel|sini))?/i.test(cmd) && !/\b(?:role|server|guild)\b/i.test(cmd)) {
    return { action: 'music_leave' };
  }
  if (/\b(?:masuk|join)\s+(?:ke\s+)?(?:vc|voice)(?:\s+(.+))?$/i.test(cmd)) {
    const jm = cmd.match(/\b(?:masuk|join)\s+(?:ke\s+)?(?:vc|voice)(?:\s+(.+))?$/i);
    return { action: 'music_join', voiceChannelRef: jm?.[1]?.trim() || null };
  }
  if (/\b(?:volume|vol)\s+(\d{1,3})/i.test(cmd)) {
    const vm = cmd.match(/\b(?:volume|vol)\s+(\d{1,3})/i);
    return { action: 'music_volume', percent: Math.min(150, Math.max(1, Number.parseInt(vm[1], 10))) };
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
    'CRITICAL: If the user message does NOT clearly match a supported action (or is casual chat / general Q&A / unsupported), you MUST return {"action":"unknown"}. NEVER guess or force-map to chatter_ai_toggle, chatter_toggle, help, or say.',
    'STRICT RULE: NEVER output placeholder strings like "caller", "self", "me", "here", "user_id", or "channel_id". ALWAYS use exact numeric Discord IDs from the live context below (or exact channel/role name from context).',
    'If the caller refers to themselves ("gua"/"gue"/"aku"/"me"), use the exact Caller numeric ID.',
    'If the caller says "dia"/"orang ini" when replying to a message, use the exact Replied user numeric ID.',
    'If the caller says "ke sini"/"here" for voice_move, use the exact Caller current VC ID.',
    'Supported schemas:',
    '- help: {}',
    '- giveaway_start: { prize, channelId, durationMinutes, winners }',
    '- giveaway_end / giveaway_reroll: { messageId }',
    '- voice_move: { moveAll, targetUserId, targetUserIds[], sourceChannelRef, destChannelRef }',
    '- voice_mute_all / voice_unmute_all: { sourceChannelRef }',
    '- voice_kick / voice_mute / voice_unmute / voice_deafen / voice_undeafen: { targetUserId, targetUserIds[], reason }',
    '- channel_create: { name, channelType ("text"|"voice"|"category"|"announcement"|"forum"|"stage"), parentRef, clonePermissionsFromRef }',
    '- channel_edit: { channelRef, newName, topic, slowmodeSec, userLimit, parentRef, clonePermissionsFromRef }',
    '- channel_clone: { channelRef, newName } | channel_nuke: { channelRef, reason } | levelup_channel_set: { channelId, enabled }',
    '- category_clone: { categoryRef, newName }',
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
    '- slowmode: { seconds, channelId } | lock / unlock: { channelId, reason } | nick: { targetUserId, nickname } | xp_adjust: { mode ("add"|"remove"|"set"|"reset"), targetUserId, amount, reason } | xp_boost: { mode ("start"|"stop"|"status"), multiplier, durationMinutes, label, channelId } | daily_reset: { targetUserId, resetStreak, reason }',
    '- poll_create: { question, options[], channelId } | announce: { title, content, channelId } | say: { content, channelId }',
    '- logs_set: { category, channelId } | logs_toggle: { category ("message"|"mod"|"member"|"voice"|"server"|"voice_media"), enabled } | logs_ignore: { channelId } | logs_status: {} | logs_test: { category } | logs_case: { caseNumber } | logs_cases: { targetUserId } | logs_reason: { caseNumber, reason }',
    '- chatter_mode: { mode ("tongkrongan"|"santai"|"campur") } | chatter_toggle / chatter_ai_toggle: { enabled }',
    '- prefix_set: { prefix } | tag_set: { name, content } | tag_delete: { name } | reminder_create: { durationMinutes, message }',
    '- music_search: { query, voiceChannelRef } (Use music_search whenever the user asks to search/find a song first, e.g. "cari lagu", "cariin lagu", "search", instead of immediately playing it) | music_play: { query, voiceChannelRef, directPlay } | music_replay: {} | music_previous: { index } | music_autoplay: { enabled } | music_lyrics: { query } | music_join: { voiceChannelRef } | music_volume: { percent } | music_loop: { mode ("off"|"track"|"queue") } | music_pause/skip/stop/leave/shuffle/queue: {} | tts_say: { text, voiceChannelRef }',
    '- game_play: { game ("trivia"|"tf"|"scramble"|"hangman"|"guess"|"wyr"|"tictactoe"|"connect4"|"minesweeper"), category, opponentUserId, mines } | game_stats: { targetUserId } | game_leaderboard: { filter }',
    '- fun_8ball: { question } | fun_flip: {} | fun_color: { hex } | snipe: { type ("deleted"|"edited") } | server_info: {} | user_info: { targetUserId, targetUserRef }',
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
    const url = (model) => `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent`;
    const headers = {
      'Content-Type': 'application/json',
      'x-goog-api-key': config.geminiApiKey,
    };
    let res = await fetch(url(config.geminiModel), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status === 404 && config.geminiModel !== FALLBACK_MODEL) {
      res = await fetch(url(FALLBACK_MODEL), {
        method: 'POST',
        headers,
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
        .filter((s) => s && typeof s === 'object' && isAiActionPlausible(s.action, rawText))
        .slice(0, 5);
      return validSteps.length > 0 ? { steps: validSteps } : null;
    }

    if (!isAiActionPlausible(parsed.action, rawText)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseStaffPlanLocal(rawText, message = null) {
  const cleaned = String(rawText || '').replace(/<@!?\d+>/g, '').trim();
  const body = cleaned.replace(/^(?:gua|gue|aku|saya|we|gw)?\s*(?:perintah(?:kan|in)?|tolong(?:in)?|bantu|minta|suruh)\s*(?:lu|lo|kamu|bot|dong|ya|pls)?\s*/i, '').trim();
  const hasConnector = /\s*(?:;|\b(?:terus|lalu|habis\s+itu|abis\s+itu|kemudian|then)\b)\s*/i.test(body);

  if (hasConnector) {
    const parts = body
      .split(/\s*(?:;|\b(?:terus|lalu|habis\s+itu|abis\s+itu|kemudian|then)\b)\s*/i)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 5);
    if (parts.length >= 2) {
      const steps = [];
      for (const part of parts) {
        const parsed = parseStaffOrderLocal(`perintah ${part}`, message);
        if (!parsed) continue;
        const prev = steps[steps.length - 1];
        if (prev && prev.action === 'music_stop' && parsed.action === 'music_leave') continue;
        steps.push(parsed);
      }
      if (steps.length >= 2) return { steps };
      if (steps.length === 1) return steps[0];
    }
  }

  return parseStaffOrderLocal(rawText, message);
}

module.exports = {
  SUPPORTED_STAFF_ACTIONS,
  isExplicitStaffTrigger,
  isSoftStaffTrigger,
  isStaffOrderTrigger,
  hasStaffActionHint,
  isAiActionPlausible,
  isStaffMember,
  normalizeSearchName,
  levenshtein,
  parseColorHex,
  parseNaturalDurationSeconds,
  parseNaturalDurationMinutes,
  resolveGuildChannel,
  resolveGuildRole,
  resolveGuildMember,
  detectChannelType,
  extractAllTargetUserIds,
  parseStaffOrderLocal,
  parseStaffPlanLocal,
  parseStaffOrderWithAi,
};
