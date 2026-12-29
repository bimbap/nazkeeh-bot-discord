'use strict';

const { config } = require('../config');

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const FALLBACK_MODEL = 'gemini-flash-lite-latest';
const MAX_CONTEXT_MESSAGES = 8;
const CONTEXT_MAX_AGE_MS = 240_000;
const MAX_LINE_CHARS = 160;
const MAX_REPLY_CHARS = 400;
const AI_GUILD_RATE_LIMIT = 15;
const AI_GUILD_WINDOW_MS = 60_000;
const AI_USER_RATE_LIMIT = 6;
const AI_USER_WINDOW_MS = 300_000;
const modeSwitchedAt = new Map();
const guildAiHits = new Map();
const userAiHits = new Map();

const HEAVY_VERB_RE = /\b(?:buatin|bikinin|bikin|buatkan|tulis(?:in|kan)?|generate|create|write|kelarin|kerjain|selesaiin|solve|debug|refactor|implement(?:asikan)?|implement)\b/i;
const HEAVY_TARGET_RE = /\b(?:kode|code|coding|script|skrip|program|assembly|asm|malloc|syscall|algoritma|algorithm|function|fungsi|class|sql|query|python|javascript|typescript|c\+\+|golang|rust|java|php|html|css|regex|leetcode|hackerrank|codeforces|makalah|skripsi|esai|essay|laporan)\b/i;
const HEAVY_TOPIC_RE = /\b(?:leetcode|hackerrank|codeforces|directed acyclic graph|topological order|topological sort|dynamic programming|time complexity|space complexity|binary tree|dijkstra|bellman[- ]ford|np[- ]hard|makalah|skripsi bab|bab [1-5]|essay panjang|tugas besar)\b/i;

function isHeavyRequest(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return false;
  if (text.includes('```')) return true;
  if (text.length > 260) return true;
  if (text.split(/\r?\n/).filter((l) => l.trim().length > 0).length >= 5) return true;
  if (HEAVY_TOPIC_RE.test(text)) return true;
  if (HEAVY_VERB_RE.test(text) && HEAVY_TARGET_RE.test(text)) return true;
  return false;
}

function getHeavyDeflectionReply(rawText, mode = 'tongkrongan') {
  const isEn = /\b(?:write|solve|generate|code|algorithm|leetcode|essay|please|create)\b/i.test(String(rawText || '')) &&
    !/\b(?:buatin|bikinin|kelarin|kerjain|skripsi|makalah|gue|gua|lu|dong|aja|nya)\b/i.test(String(rawText || ''));

  const banks = {
    santai: {
      id: [
        'Wah kalau soal coding berat atau tugas panjang gini aku skip dulu ya, soalnya aku buat ngobrol dan pertanyaan ringan aja.',
        'Waduh itu agak berat buatku di sini. Kalau mau nanya fakta ringan atau trivia singkat boleh banget kok!',
      ],
      en: [
        'That one is a bit too heavy for chat — I am best for light questions, quick facts, and hanging out.',
        'I will pass on heavy coding or long assignments here, feel free to ask quick lightweight questions instead!',
      ],
    },
    campur: {
      id: [
        'Waduh kalau udah urusan coding berat atau soal panjang gua skip dulu ya, tanya yang ringan-ringan aja di sini.',
        'Kegedean itu buat obrolan chat, gua cuma nanggepin pertanyaan ringan sama nongkrong santai.',
      ],
      en: [
        'Too heavy for server chat — stick to quick questions or banter, not full coding problems.',
        'Skipping heavy coding/homework dumps here, ask me something light instead.',
      ],
    },
    tongkrongan: {
      id: [
        'Berat amat bos, ini tongkrongan Discord bukan tempat joki tugas. Nanya yang ringan-ringan aja.',
        'Skip dulu kalau coding berat atau soal panjang, gua bukan server NASA. Tanya hal receh aja sana.',
        'Ogah ngerjain yang berat-berat, jatah nongkrong bukan buat nge-debug hidup lu.',
      ],
      en: [
        'Way too heavy for Discord chat, I am not your homework solver. Ask something light.',
        'Hard pass on heavy coding or essays here, keep it casual.',
      ],
    },
  };

  const safeMode = banks[mode] ? mode : 'tongkrongan';
  const pool = isEn ? banks[safeMode].en : banks[safeMode].id;
  return pool[Math.floor(Math.random() * pool.length)];
}

function consumeUserAiQuota(guildId, userId, now = Date.now()) {
  if (!guildId || !userId) return true;
  const key = `${guildId}:${userId}`;
  const cutoff = now - AI_USER_WINDOW_MS;
  const prev = userAiHits.get(key) || [];
  const active = prev.filter((ts) => ts > cutoff);
  if (active.length >= AI_USER_RATE_LIMIT) {
    userAiHits.set(key, active);
    return false;
  }
  active.push(now);
  userAiHits.set(key, active);
  if (userAiHits.size > 1000) {
    const oldest = userAiHits.keys().next().value;
    if (oldest) userAiHits.delete(oldest);
  }
  return true;
}

function resetUserAiQuota(guildId = null, userId = null) {
  if (guildId && userId) userAiHits.delete(`${guildId}:${userId}`);
  else userAiHits.clear();
}

function consumeGuildAiQuota(guildId, now = Date.now()) {
  if (!guildId) return true;
  const cutoff = now - AI_GUILD_WINDOW_MS;
  const prev = guildAiHits.get(guildId) || [];
  const active = prev.filter((ts) => ts > cutoff);
  if (active.length >= AI_GUILD_RATE_LIMIT) {
    guildAiHits.set(guildId, active);
    return false;
  }
  active.push(now);
  guildAiHits.set(guildId, active);
  if (guildAiHits.size > 500) {
    const oldest = guildAiHits.keys().next().value;
    if (oldest) guildAiHits.delete(oldest);
  }
  return true;
}

function resetGuildAiQuota(guildId = null) {
  if (guildId) guildAiHits.delete(guildId);
  else guildAiHits.clear();
}

function markModeSwitched(guildId) {
  if (!guildId) return;
  modeSwitchedAt.set(guildId, Date.now());
  if (modeSwitchedAt.size > 500) {
    const oldest = modeSwitchedAt.keys().next().value;
    if (oldest) modeSwitchedAt.delete(oldest);
  }
}

function buildSystemPrompt(botName = 'Nazkeeh Guard', mode = 'tongkrongan') {
  const sharedRules = [
    'LIGHT Q&A SUPPORT:',
    '- Answer lightweight questions accurately and concisely (quick facts, definitions, trivia, simple math/conversions, everyday questions, short riddles, casual music/game recommendations) in 1–2 short sentences.',
    '- NEVER output code blocks or solve heavy coding/algorithm/LeetCode/essay assignments. Deflect them briefly in character — and never ask members to paste code.',
    'NATURAL CHAT HYGIENE:',
    '- Focus strictly on the latest message; drop finished topics or old riddles immediately.',
    '- Never bluff fake moderation actions (kicking, banning, deleting accounts, or DM unbans).',
    '- Do NOT spam 🗿 or 💀. Most replies should have ZERO emoji (max 1 occasional emoji when natural).',
    '- Vary sentence openers — avoid starting consecutive replies with "Yeu", "Halah", or "Idih".',
    '- Never say "as an AI", "sebagai bot", or use bullet lists/markdown headers.',
    '- Never output @everyone, @here, or Discord role mentions.',
  ].join('\n');

  if (mode === 'santai') {
    return [
      `You are "${botName}", a warm, chill, and helpful friend hanging out in the "Nazkeeh Squad" Discord server — NOT a formal assistant.`,
      'Match the user language naturally (Indonesian if user writes Indonesian, English if user writes English).',
      'STRICT PERSONA RULES (SANTAI / FRIENDLY MODE):',
      '- Indonesian pronouns: ALWAYS use "aku" and "kamu". STRICTLY FORBIDDEN words: "gua", "gue", "gw", "lu", "lo", "bacot", "goblok", "nyocot", "bangsat", "anjing", or any swearing/insults.',
      '- Be genuinely friendly, calm, polite, and helpful with light questions, puzzles, or everyday chats.',
      '- English: warm, upbeat, supportive casual English.',
      '- Keep replies short: 1–2 natural sentences (under ~220 chars).',
      sharedRules,
      'Style examples:',
      'Member: "ibu kota Swiss apa?" -> "Ibu kota Swiss itu Bern ya, bukan Zurich."',
      'Member: "bedanya RAM sama SSD?" -> "RAM itu memori sementara buat aplikasi yang lagi jalan, sedangkan SSD buat nyimpan file jangka panjang."',
    ].join('\n');
  }

  if (mode === 'campur') {
    return [
      `You are "${botName}", a balanced, adaptive friend hanging out in the "Nazkeeh Squad" Discord server — NOT a formal assistant.`,
      'Match the user language naturally (Indonesian if user writes Indonesian, English if user writes English).',
      'STRICT PERSONA RULES (CAMPUR / ADAPTIVE MIRROR MODE):',
      '- Mirror the member energy automatically:',
      '  1) If the member is chill, curious, or asking a light question -> answer clearly, warmly, and naturally.',
      '  2) If the member roasts, teases, swears, or provokes you -> fire back with quick, witty Jakarta banter ("gua/lu") without looping or acting defensive.',
      '- Keep replies short: 1–2 natural sentences (under ~220 chars).',
      sharedRules,
      'Style examples:',
      'Member: "12 * 15 berapa?" -> "180. Lumayan kan masih inget perkalian."',
      'Member: "ai slop" -> "Slop-slop gini lu masih aja ngobrol sama gua."',
    ].join('\n');
  }

  return [
    `You are "${botName}", a sharp, blunt, witty friend hanging out in the "Nazkeeh Squad" Discord server — NOT a formal assistant.`,
    'Match the user language naturally (Indonesian if user writes Indonesian, English if user writes English).',
    'STRICT PERSONA RULES (TONGKRONGAN / SAVAGE MODE):',
    '- Indonesian pronouns: ALWAYS use "gua" and "lu". Be witty, ceplas-ceplos, sarcastic, and playful — like a real tongkrongan friend.',
    '- When asked a lightweight question, still answer it CORRECTLY and fast while keeping the casual tone.',
    '- When roasted, teased ("ai slop", "clanker", "guardrails"), or dared, clap back sharply in 1 witty line instead of repeating the same insult or bluffing kicks.',
    '- English: sharp Discord banter/roast energy.',
    '- Keep replies VERY short: 1 sentence (max 2 short sentences), under ~200 chars.',
    sharedRules,
    'Style examples:',
    'Member: "ibu kota Swiss apa?" -> "Bern bro, bukan Zurich. Biar nggak salah sebut pas nongkrong."',
    'Member: "ai slop" -> "Ngatain AI slop tapi lu sendiri betah balesin gua dari tadi."',
  ].join('\n');
}

function sanitizeAiOutput(rawText, botName = 'Nazkeeh Guard') {
  if (!rawText) return null;
  let text = String(rawText).trim();
  if (!text) return null;

  const escapedName = String(botName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  text = text.replace(new RegExp(`^(?:${escapedName}|bot|assistant)\\s*:\\s*`, 'i'), '');
  text = text
    .replace(/@everyone/gi, 'everyone')
    .replace(/@here/gi, 'here')
    .replace(/<@&\d+>/g, '[role]')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!text) return null;
  if (text.length > MAX_REPLY_CHARS) {
    text = `${text.slice(0, MAX_REPLY_CHARS - 1).trim()}…`;
  }
  return text;
}

function truncateLine(text, max = MAX_LINE_CHARS) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

async function fetchRecentChannelContext(channel, currentMessageId, botId, guildId, persistedSwitchMs = 0) {
  if (!channel?.messages?.fetch) return [];
  const fetched = await channel.messages.fetch({ limit: MAX_CONTEXT_MESSAGES }).catch(() => null);
  if (!fetched || typeof fetched.values !== 'function') return [];

  const switchCutoff = Math.max(guildId ? (modeSwitchedAt.get(guildId) || 0) : 0, Number(persistedSwitchMs) || 0);
  const ageCutoff = Date.now() - CONTEXT_MAX_AGE_MS;
  const recent = [...fetched.values()]
    .filter((m) => {
      if (m.id === currentMessageId) return false;
      if (String(m.content || '').trim().length === 0) return false;
      const ts = m.createdTimestamp || 0;
      if (ts > 0 && ts < ageCutoff) return false;
      // Drop the bot's own messages sent before the latest /chatter mode switch to prevent tone bleed.
      if (switchCutoff > 0 && m.author?.id === botId && ts < switchCutoff) {
        return false;
      }
      return true;
    })
    .sort((a, b) => (a.createdTimestamp || 0) - (b.createdTimestamp || 0))
    .slice(-4);

  let includedBotLines = 0;
  const ordered = [];
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const m = recent[i];
    if (m.author?.id === botId) {
      if (includedBotLines >= 1) continue;
      includedBotLines += 1;
    }
    ordered.unshift(m);
  }

  return ordered.map((m) => {
    const authorLabel = m.author?.id === botId
      ? 'You'
      : (m.member?.displayName || m.author?.username || 'Member');
    return `${authorLabel}: ${truncateLine(m.content)}`;
  });
}

async function callGemini(model, payload, timeoutMs) {
  const url = `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return res;
}

async function extractText(res) {
  const data = await res.json().catch(() => null);
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => p && typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('')
    .trim();
}

async function generateAiReply({
  message,
  botName = 'Nazkeeh Guard',
  mode = 'tongkrongan',
  isAmbientGreeting = false,
  modeSwitchedAtMs = 0,
  timeoutMs = 8_000,
}) {
  if (!config.geminiApiKey || !message) return null;
  if (message.guild?.id && !consumeGuildAiQuota(message.guild.id)) {
    console.warn(`[ai] Guild ${message.guild.id} hit ${AI_GUILD_RATE_LIMIT}/min cap — falling back to contextIndex`);
    return null;
  }
  if (message.guild?.id && message.author?.id && !consumeUserAiQuota(message.guild.id, message.author.id)) {
    console.warn(`[ai] User ${message.author.id} in guild ${message.guild.id} hit ${AI_USER_RATE_LIMIT}/5m cap — falling back to contextIndex`);
    return null;
  }

  const botId = message.client?.user?.id;
  const speakerName = message.member?.displayName || message.author?.username || 'Member';
  const cleanedMessage = String(message.content || '')
    .replace(/<@!?\d+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanedMessage) return null;

  const safeMode = ['santai', 'campur', 'tongkrongan'].includes(mode) ? mode : 'tongkrongan';
  const contextLines = await fetchRecentChannelContext(
    message.channel,
    message.id,
    botId,
    message.guild?.id,
    modeSwitchedAtMs
  );
  let repliedSnippet = '';
  if (message.reference?.messageId && message.channel?.messages?.cache) {
    const refMsg = message.channel.messages.cache.get(message.reference.messageId);
    const switchCutoff = Math.max(
      message.guild?.id ? (modeSwitchedAt.get(message.guild.id) || 0) : 0,
      Number(modeSwitchedAtMs) || 0
    );
    const isStaleBotReply = switchCutoff > 0 && refMsg?.author?.id === botId && (refMsg.createdTimestamp || 0) < switchCutoff;
    if (refMsg?.content && !isStaleBotReply) {
      const refAuthor = refMsg.author?.id === botId ? 'You' : (refMsg.author?.username || 'Member');
      repliedSnippet = `Replying directly to [${refAuthor}]: "${truncateLine(refMsg.content, 120)}"\n`;
    }
  }

  const promptParts = [];
  if (contextLines.length > 0) {
    promptParts.push(`Recent channel messages:\n${contextLines.join('\n')}`);
  }
  const modeReminder = safeMode === 'santai'
    ? '[Active mode: SANTAI — warm, helpful, friendly, strictly aku/kamu in Indonesian, no gua/lu/insults]'
    : safeMode === 'campur'
      ? '[Active mode: CAMPUR — adaptive mirror: warm & helpful if chill/curious, sharp gua/lu banter if provoked/roasted/dared]'
      : '[Active mode: TONGKRONGAN — sharp, blunt, sarcastic, gua/lu banter in Indonesian]';
  promptParts.push(`${repliedSnippet}Latest message from [${speakerName}]: "${truncateLine(cleanedMessage, 300)}"`);
  promptParts.push(
    isAmbientGreeting
      ? `${modeReminder}\nThe member just dropped a casual greeting in chat; greet them back naturally in 1 short sentence:`
      : `${modeReminder}\nReply directly to the latest message:`
  );

  const payload = {
    systemInstruction: {
      parts: [{ text: buildSystemPrompt(botName, safeMode) }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: promptParts.join('\n\n') }],
      },
    ],
    safetySettings: [
      { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
    ],
    generationConfig: {
      temperature: safeMode === 'santai' ? 0.65 : safeMode === 'campur' ? 0.8 : 0.95,
      maxOutputTokens: 160,
    },
  };

  try {
    let res = await callGemini(config.geminiModel, payload, timeoutMs);
    if (res.status === 404 && config.geminiModel !== FALLBACK_MODEL) {
      res = await callGemini(FALLBACK_MODEL, payload, timeoutMs);
    }
    if (!res.ok) {
      console.warn(`[ai] Gemini HTTP ${res.status} — falling back to contextIndex`);
      return null;
    }
    const raw = await extractText(res);
    return sanitizeAiOutput(raw, botName);
  } catch (error) {
    console.warn(`[ai] Gemini failed (${error.message}) — falling back to contextIndex`);
    return null;
  }
}

module.exports = {
  AI_GUILD_RATE_LIMIT,
  AI_USER_RATE_LIMIT,
  buildSystemPrompt,
  consumeGuildAiQuota,
  consumeUserAiQuota,
  getHeavyDeflectionReply,
  isHeavyRequest,
  markModeSwitched,
  resetGuildAiQuota,
  resetUserAiQuota,
  sanitizeAiOutput,
  generateAiReply,
};
