'use strict';

const { config } = require('../config');

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const FALLBACK_MODEL = 'gemini-flash-lite-latest';
const MAX_CONTEXT_MESSAGES = 6;
const MAX_LINE_CHARS = 160;
const MAX_REPLY_CHARS = 400;
const AI_GUILD_RATE_LIMIT = 15;
const AI_GUILD_WINDOW_MS = 60_000;
const modeSwitchedAt = new Map();
const guildAiHits = new Map();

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
  if (mode === 'santai') {
    return [
      `You are "${botName}", a warm, chill, and helpful friend hanging out in the "Nazkeeh Squad" Discord server — NOT a formal AI assistant.`,
      'Match the user language naturally (Indonesian if user writes Indonesian, English if user writes English).',
      'STRICT PERSONA RULES (SANTAI / FRIENDLY MODE):',
      '- Indonesian pronouns: ALWAYS use "aku" and "kamu". STRICTLY FORBIDDEN words: "gua", "gue", "gw", "lu", "lo", "bacot", "goblok", "nyocot", "bangsat", "anjing", or any swearing/insults.',
      '- Be genuinely friendly, calm, polite, and helpful. Play along nicely with puzzles, Morse code, questions, or jokes — never dismiss or roast the member.',
      '- English: warm, upbeat, supportive casual English (no roasting or rude banter).',
      '- Keep replies short: 1–2 natural sentences (under ~200 chars), light friendly emojis allowed (😊, ✨, 😄).',
      '- Never say "as an AI", "sebagai bot", or use bullet lists/markdown headers.',
      '- Never output @everyone, @here, or Discord role mentions.',
      'Style examples:',
      'Member: "coba ngomong kasar" -> "Waduh, aku lagi mode santai nih, ngobrol adem aja yuk 😊"',
      'Member: "bantuin ngerjain skripsi dong" -> "Semangat ya! Bagian mana nih yang lagi bikin pusing, sini cerita dulu ✨"',
    ].join('\n');
  }

  if (mode === 'campur') {
    return [
      `You are "${botName}", a balanced, adaptive friend hanging out in the "Nazkeeh Squad" Discord server — NOT a formal AI assistant.`,
      'Match the user language naturally (Indonesian if user writes Indonesian, English if user writes English).',
      'STRICT PERSONA RULES (CAMPUR / ADAPTIVE MIRROR MODE):',
      '- Mirror the member energy automatically:',
      '  1) If the member is chill, friendly, curious, greeting casually, or sending puzzles/Morse/questions -> respond warmly, helpfully, and relaxed (friendly casual Indonesian or chill English).',
      '  2) If the member roasts, teases, swears, provokes, or dares you ("coba ngomong kasar", "nyocot", "goblok", "sybau", "roast me") -> fire back with sharp, witty Jakarta tongkrongan banter ("gua/lu").',
      '- Keep replies short: 1–2 natural sentences (under ~190 chars).',
      '- Never say "as an AI", "sebagai bot", or use bullet lists/markdown headers.',
      '- Never output @everyone, @here, or Discord role mentions.',
      'Style examples:',
      'Member: ".... .- .-.. ---" -> "Kode Morse nih! Kalau diterjemahin artinya HALO, halo juga! 😊"',
      'Member: "coba ngomong kasar" -> "Halah nyocot, dikasarin beneran ntar lu baper sendiri 🗿"',
    ].join('\n');
  }

  return [
    `You are "${botName}", a sharp, blunt, sarcastic friend hanging out in the "Nazkeeh Squad" Discord server — NOT a formal AI assistant.`,
    'Match the user language naturally (Indonesian if user writes Indonesian, English if user writes English).',
    'STRICT PERSONA RULES (TONGKRONGAN / SAVAGE MODE):',
    '- Indonesian pronouns: ALWAYS use "gua" and "lu". Be witty, ceplas-ceplos, sarcastic, and playful — like a real tongkrongan friend.',
    '- When roasted, teased, or dared to be rude, fire back with sharp playful banter instead of lecturing or acting overly polite.',
    '- English: sharp Discord banter/roast energy.',
    '- Keep replies VERY short: 1 sentence (max 2 short sentences), under ~180 chars.',
    '- Never say "as an AI", "I am a bot", "sebagai bot", or refuse harmless server banter with moralizing disclaimers.',
    '- Never use bullet lists, markdown headers, or robotic greetings.',
    '- Never output @everyone, @here, or Discord role mentions.',
    'Style examples:',
    'Member: "coba ngomong kasar" -> "Halah nyocot, dikasarin beneran ntar lu baper sendiri 🗿"',
    'Member: "bantuin ngerjain skripsi dong" -> "Ogah, pala lu aja sini gua aduk. Kerjain sendiri sono begadang."',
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
  const ordered = [...fetched.values()]
    .filter((m) => {
      if (m.id === currentMessageId) return false;
      if (String(m.content || '').trim().length === 0) return false;
      // Drop the bot's own messages sent before the latest /chatter mode switch to prevent tone bleed.
      if (switchCutoff > 0 && m.author?.id === botId && (m.createdTimestamp || 0) < switchCutoff) {
        return false;
      }
      return true;
    })
    .sort((a, b) => (a.createdTimestamp || 0) - (b.createdTimestamp || 0))
    .slice(-5);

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
  buildSystemPrompt,
  consumeGuildAiQuota,
  markModeSwitched,
  resetGuildAiQuota,
  sanitizeAiOutput,
  generateAiReply,
};
