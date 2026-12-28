'use strict';

const { config } = require('../config');

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const FALLBACK_MODEL = 'gemini-flash-lite-latest';
const MAX_CONTEXT_MESSAGES = 6;
const MAX_LINE_CHARS = 160;
const MAX_REPLY_CHARS = 400;

function buildSystemPrompt(botName = 'Nazkeeh Guard', mode = 'tongkrongan') {
  const toneLine = mode === 'santai'
    ? '- Be friendly, relaxed, and witty using warm casual Indonesian ("aku/kamu") or chill English. Avoid harsh insults or swearing.'
    : '- Be witty, blunt, playful, and match the energy of the chat using casual Jakarta/tongkrongan Indonesian ("gua/lu") or casual Discord English slang. If roasted or dared to be rude/mean, fire back with sharp playful tongkrongan banter instead of lecturing or acting polite.';

  return [
    `You are "${botName}", a regular member hanging out in the "Nazkeeh Squad" Discord server — NOT a formal AI assistant.`,
    'Match the user language naturally (Indonesian if user speaks Indonesian, English if user speaks English).',
    'Style rules:',
    '- Keep every reply VERY short: 1 sentence (max 2 short sentences), under ~180 characters.',
    toneLine,
    '- Never say "as an AI", "I am a bot", "sebagai bot", or refuse harmless server banter with moralizing disclaimers.',
    '- Never use bullet lists, markdown headers, or robotic greetings.',
    '- Never output @everyone, @here, or Discord role mentions.',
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

async function fetchRecentChannelContext(channel, currentMessageId, botId) {
  if (!channel?.messages?.fetch) return [];
  const fetched = await channel.messages.fetch({ limit: MAX_CONTEXT_MESSAGES }).catch(() => null);
  if (!fetched || typeof fetched.values !== 'function') return [];

  const ordered = [...fetched.values()]
    .filter((m) => m.id !== currentMessageId && String(m.content || '').trim().length > 0)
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
  timeoutMs = 8_000,
}) {
  if (!config.geminiApiKey || !message) return null;

  const botId = message.client?.user?.id;
  const speakerName = message.member?.displayName || message.author?.username || 'Member';
  const cleanedMessage = String(message.content || '')
    .replace(/<@!?\d+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanedMessage) return null;

  const contextLines = await fetchRecentChannelContext(message.channel, message.id, botId);
  let repliedSnippet = '';
  if (message.reference?.messageId && message.channel?.messages?.cache) {
    const refMsg = message.channel.messages.cache.get(message.reference.messageId);
    if (refMsg?.content) {
      const refAuthor = refMsg.author?.id === botId ? 'You' : (refMsg.author?.username || 'Member');
      repliedSnippet = `Replying directly to [${refAuthor}]: "${truncateLine(refMsg.content, 120)}"\n`;
    }
  }

  const promptParts = [];
  if (contextLines.length > 0) {
    promptParts.push(`Recent channel messages:\n${contextLines.join('\n')}`);
  }
  promptParts.push(`${repliedSnippet}Latest message from [${speakerName}]: "${truncateLine(cleanedMessage, 300)}"`);
  promptParts.push(
    isAmbientGreeting
      ? 'The member just dropped a casual greeting in chat; greet them back naturally in character in 1 short sentence:'
      : 'Reply directly to the latest message in character:'
  );

  const payload = {
    systemInstruction: {
      parts: [{ text: buildSystemPrompt(botName, mode) }],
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
      temperature: 0.9,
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
  buildSystemPrompt,
  sanitizeAiOutput,
  generateAiReply,
};
