'use strict';

const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
} = require('discord.js');
const { config } = require('../config');
const {
  addWarning,
  createGiveaway,
  createPoll,
  getGiveaway,
  setLogCategoryChannel,
} = require('../db/repository');
const {
  buildGiveawayContainer,
  buildGiveawayRow,
  concludeGiveaway,
} = require('./giveaway');
const { buildPollButtons, buildPollContainer } = require('./poll');
const { LOG_CATEGORIES, LOG_CATEGORY_LABELS, logModAction } = require('./auditLog');
const { invalidateChatterCache } = require('../social/cache');
const { checkModHierarchy } = require('../utils/permissions');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const FALLBACK_MODEL = 'gemini-flash-lite-latest';
const CONFIRM_TTL_MS = 30_000;
const pendingConfirmations = new Map();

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
];

function isStaffOrderTrigger(strippedText) {
  return /\bperintah(?:in|kan)?\b/i.test(String(strippedText || ''));
}

function isStaffMember(member) {
  const perms = member?.permissions;
  if (!perms?.has) return false;
  return ALLOWED_STAFF_PERMS.some((flag) => perms.has(flag));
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
    .replace(/^(?:(?:eh|oi|woi|bro|min|tolong|gua|gue|gw|aku|saya|coba|gas|langsung)\s+)*perintah(?:in|kan)?\s+(?:lu|elu|kamu|bot|anda)?\s*(?:buat|untuk|supaya|agar|tolong|langsung)?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFirstChannelId(text) {
  const m = String(text || '').match(/<#(\d{17,20})>/);
  return m ? m[1] : null;
}

function extractFirstUserId(text) {
  const m = String(text || '').match(/<@!?(\d{17,20})>/);
  return m ? m[1] : null;
}

function extractFirstRoleId(text) {
  const m = String(text || '').match(/<@&(\d{17,20})>/);
  return m ? m[1] : null;
}

function extractReason(text) {
  const m = String(text || '').match(/\b(?:alasan|reason|karena|soal(?:nya)?)\s*[:=-]?\s*(.+)$/i);
  return m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 300) : null;
}

function parseStaffOrderLocal(rawText, message = null) {
  const original = String(rawText || '');
  const strippedNoBot = original.replace(/^<@!?\d+>\s*/g, '').trim();
  const cmd = stripOrderLead(original);
  if (!cmd) return null;

  const channelId = extractFirstChannelId(cmd) || message?.channel?.id || null;
  const targetUserId = (() => {
    const botId = message?.client?.user?.id;
    const matches = [...original.matchAll(/<@!?(\d{17,20})>/g)].map((x) => x[1]);
    return matches.find((id) => id !== botId) || null;
  })();
  const roleId = extractFirstRoleId(cmd);

  // 1. Giveaway end
  if (/\b(?:akhiri|stop|selesai(?:kan)?|end)\s+giveaway\b/i.test(cmd)) {
    const idMatch = cmd.match(/\b(\d{17,20})\b/);
    if (!idMatch) return null;
    return { action: 'giveaway_end', messageId: idMatch[1] };
  }

  // 2. Giveaway start
  if (/\bgiveaway\b/i.test(cmd)) {
    const durationMinutes = parseNaturalDurationMinutes(cmd, { min: 1, max: 10080 }) || 60;
    const winnerMatch = cmd.match(/(\d{1,2})\s*(?:pemenang|winner|winners)\b/i);
    const winners = winnerMatch ? Math.min(10, Math.max(1, Number.parseInt(winnerMatch[1], 10))) : 1;

    let prize = cmd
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
    return {
      action: 'giveaway_start',
      prize: prize.slice(0, 200),
      channelId,
      durationMinutes,
      winners,
    };
  }

  // 3. Poll create (supports "question | opt1 | opt2" or "tanya?" opsi A, B)
  if (/\b(?:poll|polling|voting|vote)\b/i.test(cmd)) {
    let body = cmd
      .replace(/^.*?\b(?:poll|polling|voting|vote)\b\s*/i, '')
      .replace(/\b(?:di|ke|in)\s+(?:channel|ch)?\s*<#\d{17,20}>/gi, ' ')
      .replace(/<#\d{17,20}>/g, ' ')
      .trim();
    if (body.includes('|')) {
      const parts = body.split('|').map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 3) {
        return {
          action: 'poll_create',
          question: parts[0].slice(0, 240),
          options: parts.slice(1, 5).map((o) => o.slice(0, 72)),
          channelId,
        };
      }
    }
    const optMatch = body.match(/^(.*?)\s+(?:opsi|pilihan|options?)\s*[:=-]?\s*(.+)$/i);
    if (optMatch) {
      const q = optMatch[1].trim();
      const opts = optMatch[2].split(/[,/|]|\batau\b|\bor\b/i).map((o) => o.trim()).filter(Boolean).slice(0, 4);
      if (q && opts.length >= 2) {
        return { action: 'poll_create', question: q.slice(0, 240), options: opts.map((o) => o.slice(0, 72)), channelId };
      }
    }
    return null;
  }

  // 4. Logs route set
  if (/\b(?:log|logs|logger)\b/i.test(cmd) && channelId) {
    let category = 'all';
    if (/\b(?:pesan|message|messages|edit|delete)\b/i.test(cmd)) category = 'message';
    else if (/\b(?:mod|moderasi|moderation|ban|kick|mute|honeypot)\b/i.test(cmd)) category = 'mod';
    else if (/\b(?:member|members|join|leave|role|nick)\b/i.test(cmd)) category = 'member';
    else if (/\b(?:voice|vc)\b/i.test(cmd)) category = 'voice';
    else if (/\b(?:server|channel|invite)\b/i.test(cmd)) category = 'server';
    return { action: 'logs_set', category, channelId };
  }

  // 5. Announce
  if (/\b(?:announce|announcement|pengumuman|umumin|umumkan)\b/i.test(cmd)) {
    let body = cmd
      .replace(/^.*?\b(?:announce|announcement|pengumuman|umumin|umumkan)\b\s*/i, '')
      .replace(/\b(?:di|ke|in)\s+(?:channel|ch)?\s*<#\d{17,20}>/gi, ' ')
      .replace(/<#\d{17,20}>/g, ' ')
      .trim();
    if (!body) return null;
    let title = 'Announcement';
    let content = body;
    if (body.includes('|')) {
      const [t, ...rest] = body.split('|');
      title = (t || 'Announcement').trim().slice(0, 120);
      content = rest.join('|').trim();
    }
    if (!content) return null;
    return { action: 'announce', title, content: content.slice(0, 2000), channelId };
  }

  // 6. Say
  if (/\b(?:say|bilang|kirim pesan|ngomong)\b/i.test(cmd)) {
    const body = cmd
      .replace(/^.*?\b(?:say|bilang|kirim pesan|ngomong)\b\s*/i, '')
      .replace(/\b(?:di|ke|in)\s+(?:channel|ch)?\s*<#\d{17,20}>/gi, ' ')
      .replace(/<#\d{17,20}>/g, ' ')
      .trim()
      .replace(/^["']|["']$/g, '');
    if (!body) return null;
    return { action: 'say', content: body.slice(0, 1800), channelId };
  }

  // 7. Purge / Clear
  if (/\b(?:purge|clear|hapus pesan|bersihin chat|hapus)\b/i.test(cmd) && /\d+/.test(cmd)) {
    const numMatch = cmd.match(/\b(\d{1,3})\b/);
    if (!numMatch) return null;
    const amount = Math.min(100, Math.max(1, Number.parseInt(numMatch[1], 10)));
    return { action: 'purge', amount, channelId };
  }

  // 8. Slowmode
  if (/\bslowmode\b/i.test(cmd)) {
    const sec = /\b(?:off|mati|matiin|0)\b/i.test(cmd) ? 0 : (parseNaturalDurationSeconds(cmd) || 0);
    return { action: 'slowmode', seconds: Math.min(21600, Math.max(0, sec)), channelId };
  }

  // 9. Lock / Unlock
  if (/\b(?:unlock|buka kunci|buka channel)\b/i.test(cmd)) {
    return { action: 'unlock', channelId, reason: extractReason(cmd) };
  }
  if (/\b(?:lock|kunci|gembok)\b/i.test(cmd)) {
    return { action: 'lock', channelId, reason: extractReason(cmd) };
  }

  // 10. Member-targeted moderation & role actions
  if (targetUserId) {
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
    if (/\bban\b/i.test(cmd) && !/\bunban\b/i.test(cmd)) {
      return { action: 'ban', targetUserId, reason: extractReason(cmd) };
    }
    if (/\b(?:nick|nickname|ganti nama|ubah nama)\b/i.test(cmd)) {
      const m = cmd.match(/\b(?:jadi|to|as|ke)\s+(.+)$/i);
      const nickname = m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 32) : '';
      if (!nickname) return null;
      return { action: 'nick', targetUserId, nickname };
    }
    if (roleId && /\b(?:cabut|hapus|remove|lepas|copot)\s+role\b/i.test(cmd)) {
      return { action: 'role_remove', targetUserId, roleId };
    }
    if (roleId && /\b(?:kasih|tambah|beri|add|give)\s+role\b/i.test(cmd)) {
      return { action: 'role_add', targetUserId, roleId };
    }
  }

  void strippedNoBot;
  return null;
}

async function parseStaffOrderWithAi(rawText, message) {
  if (!config.geminiApiKey) return null;
  const botId = message?.client?.user?.id || '';
  const channelHint = extractFirstChannelId(rawText) || message?.channel?.id || '';
  const systemInstruction = [
    'You are a strict JSON intent parser for Discord staff commands.',
    'Return ONLY a JSON object with keys: action, prize, channelId, durationMinutes, winners, messageId, question, options, title, content, targetUserId, reason, amount, seconds, nickname, roleId, category.',
    'Allowed action values: giveaway_start, giveaway_end, poll_create, announce, say, timeout, untimeout, warn, kick, ban, purge, slowmode, lock, unlock, nick, role_add, role_remove, logs_set, unknown.',
    'Use null for missing fields. Extract numeric Discord IDs from mentions (<#id>, <@id>, <@&id>). Never invent IDs.',
    'Indonesian time: 1 hari = 1440 min, 1 jam = 60 min, 1 minggu = 10080 min.',
    `Ignore bot mention ID ${botId}. Default channelId if unspecified: ${channelHint}.`,
  ].join('\n');

  const payload = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: 'user', parts: [{ text: String(rawText || '').slice(0, 500) }] }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 256,
      responseMimeType: 'application/json',
    },
  };

  try {
    const url = (model) => `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
    let res = await fetch(url(config.geminiModel), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(7_000),
    });
    if (res.status === 404 && config.geminiModel !== FALLBACK_MODEL) {
      res = await fetch(url(FALLBACK_MODEL), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(7_000),
      });
    }
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('').trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw.replace(/^```json\s*|```$/gi, '').trim());
    if (!parsed || typeof parsed !== 'object' || !parsed.action || parsed.action === 'unknown') return null;
    return parsed;
  } catch {
    return null;
  }
}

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

async function resolveTargetTextChannel(guild, channelId, fallbackChannel) {
  if (channelId) {
    const ch = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    if (ch && ch.isTextBased()) return ch;
  }
  return fallbackChannel?.isTextBased?.() ? fallbackChannel : null;
}

async function executeStaffOrder(message, parsed) {
  const guild = message.guild;
  const actor = message.member;
  const perms = actor?.permissions;
  const action = String(parsed.action || '');

  const requirePerm = (bit, label) => {
    if (!perms?.has(bit)) {
      return `Kamu nggak punya permission **${label}** buat jalanin aksi ini.`;
    }
    return null;
  };

  if (action === 'giveaway_start') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const minutes = Math.min(10080, Math.max(1, Math.floor(Number(parsed.durationMinutes) || 60)));
    const prize = String(parsed.prize || '').trim().slice(0, 200);
    const winners = Math.min(10, Math.max(1, Math.floor(Number(parsed.winners) || 1)));
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel);
    if (!prize || !channel) {
      return message.reply(buildResultPayload('Giveaway Failed', 'Hadiah atau channel tujuan nggak valid.', COLORS.DANGER));
    }
    const endsAt = new Date(Date.now() + minutes * 60_000);
    const container = buildGiveawayContainer({
      prize,
      winner_count: winners,
      host_id: message.author.id,
      ends_at: endsAt,
      ended: false,
      entries: [],
      winners: [],
    });
    const sent = await channel.send(v2Payload({ container, actionRows: [buildGiveawayRow(false)] }));
    await createGiveaway({
      messageId: sent.id,
      guildId: guild.id,
      channelId: channel.id,
      prize,
      winnerCount: winners,
      hostId: message.author.id,
      endsAt,
    });
    return message.reply(
      buildResultPayload(
        'Giveaway Started',
        `**Prize:** ${prize}\n**Channel:** <#${channel.id}>\n**Duration:** \`${formatMinutesLabel(minutes)}\` · **Winners:** \`${winners}\`\n**Message ID:** \`${sent.id}\``,
        COLORS.SUCCESS
      )
    );
  }

  if (action === 'giveaway_end') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const gw = await getGiveaway(String(parsed.messageId || '').trim());
    if (!gw || gw.guild_id !== guild.id || gw.ended) {
      return message.reply(buildResultPayload('Giveaway Not Found', 'Giveaway aktif dengan ID tersebut nggak ditemukan.', COLORS.WARNING));
    }
    await concludeGiveaway(message.client, gw);
    return message.reply(buildResultPayload('Giveaway Ended', `Berhasil mengakhiri giveaway **${gw.prize}**.`, COLORS.SUCCESS));
  }

  if (action === 'poll_create') {
    const deny = requirePerm(PermissionFlagsBits.ManageMessages, 'Manage Messages');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel);
    const opts = Array.isArray(parsed.options) ? parsed.options.map((o) => String(o).trim().slice(0, 72)).filter(Boolean).slice(0, 4) : [];
    const question = String(parsed.question || '').trim().slice(0, 240);
    if (!channel || !question || opts.length < 2) {
      return message.reply(buildResultPayload('Poll Failed', 'Format poll: `poll pertanyaan | opsi 1 | opsi 2`.', COLORS.WARNING));
    }
    const sent = await channel.send({
      ...v2Payload({ container: buildPollContainer({ question, options: opts, votes: {} }), actionRows: [buildPollButtons(opts)] }),
      allowedMentions: { parse: [] },
    });
    await createPoll({
      messageId: sent.id,
      guildId: guild.id,
      channelId: channel.id,
      question,
      options: opts,
      createdBy: message.author.id,
    });
    return message.reply(buildResultPayload('Poll Created', `**Question:** ${question}\n**Channel:** <#${channel.id}>`, COLORS.SUCCESS));
  }

  if (action === 'announce') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel);
    const title = String(parsed.title || 'Announcement').trim().slice(0, 120);
    const content = String(parsed.content || '').trim().slice(0, 2000);
    if (!channel || !content) {
      return message.reply(buildResultPayload('Announce Failed', 'Isi pengumuman atau channel nggak valid.', COLORS.WARNING));
    }
    const card = buildContainer({
      color: COLORS.GOLD,
      header: `## ${title}`,
      sections: [content],
      footer: `By ${message.author.tag}`,
    });
    await channel.send(v2Payload({ container: card }));
    return message.reply(buildResultPayload('Announcement Sent', `Terkirim ke <#${channel.id}>.`, COLORS.SUCCESS));
  }

  if (action === 'say') {
    const deny = requirePerm(PermissionFlagsBits.ManageMessages, 'Manage Messages');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel);
    const content = String(parsed.content || '').trim().slice(0, 1800);
    if (!channel || !content) {
      return message.reply(buildResultPayload('Say Failed', 'Teks pesan atau channel nggak valid.', COLORS.WARNING));
    }
    await channel.send({ content, allowedMentions: { parse: ['users'] } });
    return message.reply(buildResultPayload('Message Sent', `Pesan terkirim ke <#${channel.id}>.`, COLORS.SUCCESS));
  }

  if (action === 'purge') {
    const deny = requirePerm(PermissionFlagsBits.ManageMessages, 'Manage Messages');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel);
    const amount = Math.min(100, Math.max(1, Math.floor(Number(parsed.amount) || 0)));
    if (!channel || !amount || !channel.bulkDelete) {
      return message.reply(buildResultPayload('Purge Failed', 'Jumlah pesan atau channel nggak valid.', COLORS.WARNING));
    }
    const deleted = await channel.bulkDelete(amount, true).catch(() => null);
    if (!deleted) return message.reply(buildResultPayload('Purge Failed', 'Gagal hapus pesan (cek permission bot).', COLORS.DANGER));
    void logModAction(guild, {
      action: 'Purge',
      moderator: `${message.author}`,
      detail: `Deleted \`${deleted.size}\` message(s) in <#${channel.id}>`,
      color: COLORS.WARNING,
    });
    return message.reply(buildResultPayload('Messages Purged', `Hapus \`${deleted.size}\` pesan di <#${channel.id}>.`, COLORS.SUCCESS));
  }

  if (action === 'slowmode') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel);
    const seconds = Math.min(21600, Math.max(0, Math.floor(Number(parsed.seconds) || 0)));
    if (!channel?.setRateLimitPerUser) return message.reply(buildResultPayload('Slowmode Failed', 'Channel nggak mendukung slowmode.', COLORS.WARNING));
    await channel.setRateLimitPerUser(seconds, `Staff command by ${message.author.tag}`);
    return message.reply(buildResultPayload('Slowmode Updated', `Slowmode <#${channel.id}> diset ke \`${seconds}s\`.`, COLORS.SUCCESS));
  }

  if (action === 'lock' || action === 'unlock') {
    const deny = requirePerm(PermissionFlagsBits.ManageChannels, 'Manage Channels');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, message.channel);
    if (!channel?.permissionOverwrites) return message.reply(buildResultPayload('Channel Error', 'Channel nggak ditemukan.', COLORS.WARNING));
    const locked = action === 'lock';
    await channel.permissionOverwrites.edit(guild.roles.everyone, {
      SendMessages: locked ? false : null,
    }, { reason: parsed.reason || `Staff command by ${message.author.tag}` });
    void logModAction(guild, {
      action: locked ? 'Channel Lock' : 'Channel Unlock',
      moderator: `${message.author}`,
      detail: `<#${channel.id}>`,
      reason: parsed.reason || null,
      color: locked ? COLORS.DANGER : COLORS.SUCCESS,
    });
    return message.reply(
      buildResultPayload(
        locked ? 'Channel Locked' : 'Channel Unlocked',
        `<#${channel.id}> berhasil ${locked ? 'dikunci' : 'dibuka'}.`,
        COLORS.SUCCESS
      )
    );
  }

  if (action === 'logs_set') {
    const deny = requirePerm(PermissionFlagsBits.ManageGuild, 'Manage Server');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const cat = parsed.category === 'all' || LOG_CATEGORIES.includes(parsed.category) ? parsed.category : 'all';
    const channel = await resolveTargetTextChannel(guild, parsed.channelId, null);
    if (!channel) return message.reply(buildResultPayload('Logs Failed', 'Channel log tujuan nggak valid.', COLORS.WARNING));
    await setLogCategoryChannel(guild.id, cat, channel.id);
    invalidateChatterCache(guild.id);
    const label = cat === 'all' ? 'Default Fallback' : LOG_CATEGORY_LABELS[cat];
    return message.reply(buildResultPayload('Log Route Updated', `**${label}** logs diarahkan ke <#${channel.id}>.`, COLORS.SUCCESS));
  }

  // Member-targeted actions
  const targetId = String(parsed.targetUserId || '').trim();
  if (!/^\d{17,20}$/.test(targetId)) {
    return message.reply(buildResultPayload('Target Missing', 'Tag member yang mau ditindak dulu ya.', COLORS.WARNING));
  }
  const targetMember = await guild.members.fetch(targetId).catch(() => null);
  if (!targetMember) {
    return message.reply(buildResultPayload('Member Not Found', `Member <@${targetId}> nggak ditemukan di server.`, COLORS.WARNING));
  }

  if (['timeout', 'untimeout', 'warn', 'kick', 'ban'].includes(action)) {
    const hierarchy = checkModHierarchy(actor, targetId, targetMember, guild);
    if (!hierarchy.ok) {
      return message.reply(buildResultPayload('Action Blocked', hierarchy.reason, COLORS.DANGER));
    }
  }

  if (action === 'timeout') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    if (!targetMember.moderatable) return message.reply(buildResultPayload('Failed', 'Bot nggak bisa timeout member ini.', COLORS.DANGER));
    const mins = Math.min(40320, Math.max(1, Math.floor(Number(parsed.durationMinutes) || 10)));
    await targetMember.timeout(mins * 60_000, parsed.reason || `Staff command by ${message.author.tag}`);
    void logModAction(guild, {
      action: 'Timeout',
      moderator: `${message.author}`,
      target: `${targetMember.user.tag} (<@${targetId}>)`,
      targetUser: targetMember.user,
      duration: formatMinutesLabel(mins),
      reason: parsed.reason || null,
      color: COLORS.WARNING,
    });
    return message.reply(buildResultPayload('Member Timed Out', `<@${targetId}> di-timeout selama \`${formatMinutesLabel(mins)}\`.`, COLORS.SUCCESS));
  }

  if (action === 'untimeout') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    await targetMember.timeout(null, parsed.reason || `Staff command by ${message.author.tag}`);
    void logModAction(guild, {
      action: 'Untimeout',
      moderator: `${message.author}`,
      target: `${targetMember.user.tag} (<@${targetId}>)`,
      targetUser: targetMember.user,
      reason: parsed.reason || null,
      color: COLORS.SUCCESS,
    });
    return message.reply(buildResultPayload('Timeout Removed', `Timeout untuk <@${targetId}> dicabut.`, COLORS.SUCCESS));
  }

  if (action === 'warn') {
    const deny = requirePerm(PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const reason = String(parsed.reason || 'Issued via staff command').slice(0, 300);
    await addWarning(guild.id, targetId, message.author.id, reason);
    void logModAction(guild, {
      action: 'Warn',
      moderator: `${message.author}`,
      target: `${targetMember.user.tag} (<@${targetId}>)`,
      targetUser: targetMember.user,
      reason,
      color: COLORS.WARNING,
    });
    return message.reply(buildResultPayload('Member Warned', `Warning diberikan ke <@${targetId}>.\n**Reason:** ${reason}`, COLORS.SUCCESS));
  }

  if (action === 'kick') {
    const deny = requirePerm(PermissionFlagsBits.KickMembers, 'Kick Members');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    if (!targetMember.kickable) return message.reply(buildResultPayload('Failed', 'Bot nggak bisa kick member ini.', COLORS.DANGER));
    await targetMember.kick(parsed.reason || `Staff command by ${message.author.tag}`);
    void logModAction(guild, {
      action: 'Kick',
      moderator: `${message.author}`,
      target: `${targetMember.user.tag} (<@${targetId}>)`,
      targetUser: targetMember.user,
      reason: parsed.reason || null,
      color: COLORS.WARNING,
    });
    return message.reply(buildResultPayload('Member Kicked', `<@${targetId}> berhasil di-kick dari server.`, COLORS.SUCCESS));
  }

  if (action === 'ban') {
    const deny = requirePerm(PermissionFlagsBits.BanMembers, 'Ban Members');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    if (!targetMember.bannable) return message.reply(buildResultPayload('Failed', 'Bot nggak bisa ban member ini.', COLORS.DANGER));
    pruneConfirmations();
    const token = crypto.randomBytes(5).toString('hex');
    pendingConfirmations.set(token, {
      ownerId: message.author.id,
      guildId: guild.id,
      action: 'ban',
      targetId,
      targetTag: targetMember.user.tag,
      reason: parsed.reason || `Staff command by ${message.author.tag}`,
      expiresAt: Date.now() + CONFIRM_TTL_MS,
    });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`staff_confirm:${token}`).setLabel('Confirm Ban').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`staff_cancel:${token}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    );
    const card = buildContainer({
      color: COLORS.DANGER,
      header: '## Confirm Permanent Ban',
      sections: [`Yakin mau **BAN** <@${targetId}> (\`${targetMember.user.tag}\`)?\n**Reason:** ${parsed.reason || 'No reason provided'}`],
      footer: 'Expires in 30s · Only requester can confirm',
    });
    return message.reply({ ...v2Payload({ container: card, actionRows: [row] }), allowedMentions: { parse: [] } });
  }

  if (action === 'nick') {
    const deny = requirePerm(PermissionFlagsBits.ManageNicknames, 'Manage Nicknames');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const nick = String(parsed.nickname || '').trim().slice(0, 32);
    await targetMember.setNickname(nick, `Staff command by ${message.author.tag}`);
    return message.reply(buildResultPayload('Nickname Updated', `Nickname <@${targetId}> diubah jadi \`${nick}\`.`, COLORS.SUCCESS));
  }

  if (action === 'role_add' || action === 'role_remove') {
    const deny = requirePerm(PermissionFlagsBits.ManageRoles, 'Manage Roles');
    if (deny) return message.reply(buildResultPayload('Permission Denied', deny, COLORS.DANGER));
    const role = guild.roles.cache.get(String(parsed.roleId || ''));
    if (!role || role.managed || (guild.members.me && role.position >= guild.members.me.roles.highest.position)) {
      return message.reply(buildResultPayload('Role Error', 'Role nggak valid atau posisinya lebih tinggi dari bot.', COLORS.DANGER));
    }
    if (actor.id !== guild.ownerId && role.position >= actor.roles.highest.position) {
      return message.reply(buildResultPayload('Role Error', 'Kamu nggak bisa mengatur role yang setara/lebih tinggi dari role kamu.', COLORS.DANGER));
    }
    if (action === 'role_add') await targetMember.roles.add(role, `Staff command by ${message.author.tag}`);
    else await targetMember.roles.remove(role, `Staff command by ${message.author.tag}`);
    return message.reply(
      buildResultPayload(
        action === 'role_add' ? 'Role Added' : 'Role Removed',
        `Role <@&${role.id}> ${action === 'role_add' ? 'diberikan ke' : 'dicabut dari'} <@${targetId}>.`,
        COLORS.SUCCESS
      )
    );
  }

  return message.reply(buildResultPayload('Unsupported Action', 'Perintah belum dikenali. Coba sebut aksi + target lebih jelas.', COLORS.WARNING));
}

async function handleStaffOrderMessage(message, strippedText) {
  if (!isStaffMember(message.member)) {
    await message.reply({
      content: 'Fitur `@Bot perintah` khusus buat staff server ya',
      allowedMentions: { parse: [], repliedUser: true },
    }).catch(() => {});
    return true;
  }

  let parsed = parseStaffOrderLocal(message.content, message);
  if (!parsed && config.geminiApiKey) {
    await message.channel.sendTyping().catch(() => {});
    parsed = await parseStaffOrderWithAi(message.content, message);
  }

  if (!parsed) {
    await message.reply(
      buildResultPayload(
        'Perintah Belum Jelas',
        'Contoh yang bisa langsung jalan:\n• `@Bot perintah bikin giveaway OwO balance 10k di #giveaway durasi 1 hari`\n• `@Bot perintah timeout @user 10 menit alasan spam`\n• `@Bot perintah purge 20`\n• `@Bot perintah lock #channel`\n• `@Bot perintah announce Judul | Isi pengumuman di #info`\n• `@Bot perintah poll Mabar apa? | Valo | Minecraft`',
        COLORS.WARNING
      )
    ).catch(() => {});
    return true;
  }

  try {
    await executeStaffOrder(message, parsed);
  } catch (error) {
    console.error('[staffCommands]', error.message);
    await message.reply(
      buildResultPayload('Command Failed', `Gagal eksekusi: \`${String(error.message).slice(0, 200)}\``, COLORS.DANGER)
    ).catch(() => {});
  }

  void strippedText;
  return true;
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
    await interaction.reply({ content: 'Hanya staff yang meminta perintah ini yang bisa konfirmasi.', flags: EPHEMERAL }).catch(() => {});
    return true;
  }

  pendingConfirmations.delete(token);

  if (!isConfirm) {
    await interaction.update(buildResultPayload('Cancelled', `Ban untuk <@${entry.targetId}> dibatalkan.`, COLORS.NEUTRAL)).catch(() => {});
    return true;
  }

  const targetMember = await interaction.guild.members.fetch(entry.targetId).catch(() => null);
  if (!targetMember || !targetMember.bannable) {
    await interaction.update(buildResultPayload('Ban Failed', 'Member sudah keluar atau bot nggak bisa ban.', COLORS.DANGER)).catch(() => {});
    return true;
  }

  await targetMember.ban({ reason: entry.reason });
  void logModAction(interaction.guild, {
    action: 'Ban',
    moderator: `${interaction.user}`,
    target: `${entry.targetTag} (<@${entry.targetId}>)`,
    targetUser: targetMember.user,
    duration: 'Permanent',
    reason: entry.reason,
    color: COLORS.DANGER,
  });
  await interaction.update(buildResultPayload('Member Banned', `<@${entry.targetId}> (\`${entry.targetTag}\`) berhasil di-ban.`, COLORS.SUCCESS)).catch(() => {});
  return true;
}

module.exports = {
  isStaffOrderTrigger,
  isStaffMember,
  parseNaturalDurationSeconds,
  parseNaturalDurationMinutes,
  parseStaffOrderLocal,
  handleStaffOrderMessage,
  handleStaffOrderButton,
};
