'use strict';

const { ActivityType } = require('discord.js');
const { getHolidayChatReply } = require('../features/holidays');
const {
  classifyMessage,
  generateAmbientReply,
  generateContextReply,
  matchesAmbientGreeting,
  pickNonRepeating,
} = require('./contextIndex');
const {
  generateContextReply: generateLegacyContextReply,
} = require('./archive/contextIndex.v3.15.legacy');

const LEVEL_UP_TEMPLATES = [
  'Gokil {user}! Naik ke **Level {level}** nih, makin aktif aja 🔥',
  'Wih mantap {user}, resmi tembus **Level {level}**! Traktir kopi dong ☕',
  'Cie {user} naik ke **Level {level}** 🎉 Jangan lupa minum air putih ya!',
  'GGWP {user}! Resmi nyentuh **Level {level}**, aim & XP sama-sama gacor 🎯',
  'Anjay {user} naik ke **Level {level}** 🚀 Lebih cepet naik level daripada selesaiin revisi!',
  'Woi {user} udah **Level {level}** aja! Bagi-bagi tips biar nggak gabut dong 👀',
  'Selamat {user}, sekarang **Level {level}**! Semoga rezekinya ikutan naik terus ✨',
  'Mantul {user}! Tembus **Level {level}**, saatnya klaim `/level daily` biar makin melesat ⚡',
  'Cieee {user} resmi **Level {level}** — admin boleh kasih tepuk tangan nih 👏',
  'Nggak ada rem {user}! Gas terus dari **Level {level}** ke puncak `/level leaderboard` 🏆',
  'Respek buat {user} yang baru saja mencapai **Level {level}**! Ngopi dulu bosku ☕',
  'Waduh {user} ngebut banget ke **Level {level}**, yang lain jangan mau kalah ya 😎',
  'Level up detected! {user} → **Level {level}** ✨ Proud of you!',
  'Buset {user} tiba-tiba **Level {level}** aja, ketahuan rajin nongkrong di sini 🤣',
  'Keren {user}! **Level {level}** unlocked — semangat terus ya di Nazkeeh Squad 💙',
];

const VOICE_KICK_TEMPLATES = [
  'yahh... kok aku di kick sihh?? padahal lagi nyetel **{title}** 🥺',
  'yahh... kok aku di kick sihh?? salah aku apa 😭',
  'jahat banget aku di kick pas lagi asik nyetel musik... yaudah deh aku ngambek 😤',
  'lho kok aku diusir dari VC sih? baru juga nyanyi **{title}** 🥺',
];

const VOICE_MUTE_TEMPLATES = [
  'ehh... kok aku di mute sihh?? gimana kalian mau denger **{title}** kalau mulutku dibungkam 😭',
  'yahh... kok aku di server mute sihh?? kan lagi asik nyetel **{title}** 🥺',
  'lho kok aku di-mute? yaudah deh aku nyanyi dalam hati aja... 🤐',
  'jahat banget lagi nyanyi **{title}** malah di-mute 😭 unmute dong biar lagunya kedengeran!',
];

const VOICE_UNMUTE_TEMPLATES = [
  'nah gitu dong di-unmute, lanjut goyang lagii 🎧✨',
  'akhirnya bisa bersuara lagi! makasih udah di-unmute 🙌',
];

const VOICE_MOVE_TEMPLATES = [
  'ehh... kok aku dipindah ke **{channel}** sihh?? yaudah deh aku lanjut nyetel **{title}** di sini 🏃‍♂️🎧',
  'woi main seret-seret aja ke **{channel}** 😭 untung kabel mic aku gak putus!',
  'pindah tempat nongkrong ke **{channel}** nih? oke gas lanjut musiknya! 🎶',
  'lho kok tahu-tahu udah di **{channel}** aja?! siapa nih yang narik aku 👀',
];

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const ADAPTIVE_BANTER_INTENTS = new Set(['roast_banter', 'dare_challenge', 'disappointed']);

function generateMentionReply(rawText = '', options = {}) {
  const holidayReply = getHolidayChatReply(rawText, { mode: options?.mode });
  if (holidayReply) return holidayReply;
  if (options?.mode === 'santai') {
    return generateLegacyContextReply(rawText, options);
  }
  if (options?.mode === 'campur') {
    const { intent } = classifyMessage(rawText);
    return ADAPTIVE_BANTER_INTENTS.has(intent)
      ? generateContextReply(rawText, options)
      : generateLegacyContextReply(rawText, options);
  }
  return generateContextReply(rawText, options);
}

function generateLevelUpMessage(userMention, level, unlockedRoles = [], channelId = 'levelup') {
  const template = pickNonRepeating(LEVEL_UP_TEMPLATES, `lvl_${channelId}`);
  const base = template
    .replaceAll('{user}', userMention)
    .replaceAll('{level}', String(level));
  if (unlockedRoles.length > 0) {
    return `${base} Unlocked role(s): ${unlockedRoles.join(', ')}.`;
  }
  return base;
}

function generateVoiceKickMessage(trackTitle = '') {
  const safeTitle = String(trackTitle || '').trim() || 'musik';
  return pickRandom(VOICE_KICK_TEMPLATES).replaceAll('{title}', safeTitle);
}

function generateVoiceMuteMessage(trackTitle = '') {
  const safeTitle = String(trackTitle || '').trim() || 'musik';
  return pickRandom(VOICE_MUTE_TEMPLATES).replaceAll('{title}', safeTitle);
}

function generateVoiceUnmuteMessage() {
  return pickRandom(VOICE_UNMUTE_TEMPLATES);
}

function generateVoiceMoveMessage(channelName = '', trackTitle = '') {
  const safeChannel = String(channelName || '').trim() || 'VC lain';
  const safeTitle = String(trackTitle || '').trim() || 'musik';
  return pickRandom(VOICE_MOVE_TEMPLATES)
    .replaceAll('{channel}', safeChannel)
    .replaceAll('{title}', safeTitle);
}

function findMatchingCustomReply(messageContent, customReplies = []) {
  const text = String(messageContent || '').trim();
  if (!text || customReplies.length === 0) return null;

  for (const item of customReplies) {
    const trigger = String(item.trigger_text || '').trim();
    if (!trigger) continue;
    const pattern = new RegExp(`(^|\\s)${escapeRegex(trigger)}($|\\s|[!?.,])`, 'i');
    if (pattern.test(text)) {
      return {
        replyText: item.reply_text,
        imageUrl: item.image_url || null,
      };
    }
  }
  return null;
}

function getPresenceStatuses(defaultStatus) {
  const mainText = (defaultStatus && defaultStatus.trim()) || 'Nazkeeh Squad | /help';
  return [
    { type: ActivityType.Playing, text: mainText },
    { type: ActivityType.Listening, text: '/music play | n!play' },
    { type: ActivityType.Playing, text: 'Mini-Games | Use /game' },
    { type: ActivityType.Listening, text: 'Auto-VC TTS | Use /speak' },
    { type: ActivityType.Watching, text: '{members} members | /help' },
  ];
}

module.exports = {
  pickRandom,
  generateMentionReply,
  matchesAmbientGreeting,
  generateAmbientReply,
  generateLevelUpMessage,
  generateVoiceKickMessage,
  generateVoiceMuteMessage,
  generateVoiceUnmuteMessage,
  generateVoiceMoveMessage,
  findMatchingCustomReply,
  getPresenceStatuses,
};
