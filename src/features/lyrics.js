'use strict';

const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { config } = require('../config');
const { cleanTrackTitleForSearch } = require('../music/manager');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const LYRICS_TTL_MS = 10 * 60_000;
const MAX_LYRICS_SESSIONS = 100;
const LYRICS_PAGE_CHARS = 1500;
const lyricsSessions = new Map();

function pruneLyricsSessions(now = Date.now()) {
  for (const [id, session] of lyricsSessions.entries()) {
    if (session.expiresAt <= now) lyricsSessions.delete(id);
  }
  while (lyricsSessions.size >= MAX_LYRICS_SESSIONS) {
    const oldest = lyricsSessions.keys().next().value;
    if (!oldest) break;
    lyricsSessions.delete(oldest);
  }
}

const NON_LATIN_REGEX = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u0400-\u04ff\u0e00-\u0e7f\u0600-\u06ff]/;

function hasNonLatinScript(text) {
  return NON_LATIN_REGEX.test(String(text || ''));
}

function createLyricsSession({ ownerId, title, artist, source, pages }) {
  pruneLyricsSessions();
  const id = crypto.randomBytes(4).toString('hex');
  const session = {
    id,
    ownerId,
    title: String(title || 'Unknown Title'),
    artist: String(artist || ''),
    source: String(source || 'LRCLIB'),
    pages: Array.isArray(pages) ? pages : [],
    translatedPages: {},
    romanizedPages: {},
    viewMode: 'original', // 'original' | 'romanized' | 'translated'
    page: 0,
    expiresAt: Date.now() + LYRICS_TTL_MS,
  };
  lyricsSessions.set(id, session);
  return session;
}

function getLyricsSession(id) {
  const session = lyricsSessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    lyricsSessions.delete(id);
    return null;
  }
  return session;
}

function stripLrcTimestamps(synced) {
  return String(synced || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*/g, '').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function paginateLyrics(text, maxChars = LYRICS_PAGE_CHARS) {
  const lines = String(text || '').replace(/\r/g, '').trim().split('\n');
  const pages = [];
  let buf = '';

  for (const line of lines) {
    const next = buf ? `${buf}\n${line}` : line;
    if (next.length > maxChars && buf) {
      pages.push(buf.trim());
      buf = line.slice(0, maxChars);
    } else {
      buf = next;
    }
  }
  if (buf.trim()) pages.push(buf.trim());
  return pages.length > 0 ? pages : ['No lyrics text available.'];
}

async function fetchLyrics(rawQuery, durationSec = 0) {
  const cleaned = cleanTrackTitleForSearch(rawQuery) || String(rawQuery || '').trim();
  if (!cleaned) return null;

  try {
    const res = await fetch(
      `https://lrclib.net/api/search?q=${encodeURIComponent(cleaned)}`,
      {
        headers: { 'User-Agent': 'NazkeehGuard/3.18 (Discord Bot)' },
        signal: AbortSignal.timeout(8_000),
      }
    );
    if (res.ok) {
      const list = await res.json();
      const candidates = (Array.isArray(list) ? list : []).filter(
        (item) => (item.plainLyrics && item.plainLyrics.trim()) || (item.syncedLyrics && item.syncedLyrics.trim())
      );
      if (candidates.length > 0) {
        let best = candidates[0];
        if (durationSec > 0) {
          let bestDiff = Math.abs((Number(best.duration) || 0) - durationSec);
          for (const item of candidates.slice(1)) {
            const diff = Math.abs((Number(item.duration) || 0) - durationSec);
            if (diff < bestDiff) {
              best = item;
              bestDiff = diff;
            }
          }
        }
        const lyricsText = (best.plainLyrics && best.plainLyrics.trim())
          ? best.plainLyrics.trim()
          : stripLrcTimestamps(best.syncedLyrics);
        return {
          title: best.trackName || cleaned,
          artist: best.artistName || '',
          source: 'LRCLIB',
          pages: paginateLyrics(lyricsText),
        };
      }
    }
  } catch {
    // Fall through to lyrics.ovh
  }

  const split = cleaned.split(/\s+[-–]\s+/);
  if (split.length >= 2) {
    const artist = split[0].trim();
    const title = split.slice(1).join(' - ').trim();
    try {
      const res = await fetch(
        `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
        { signal: AbortSignal.timeout(6_000) }
      );
      if (res.ok) {
        const data = await res.json();
        if (data?.lyrics && data.lyrics.trim()) {
          return {
            title,
            artist,
            source: 'lyrics.ovh',
            pages: paginateLyrics(data.lyrics.trim()),
          };
        }
      }
    } catch {
      // No fallback left
    }
  }

  return null;
}

async function translateLyricsPage(text) {
  if (!config.geminiApiKey || !text) return null;
  try {
    const model = config.geminiModel || 'gemini-3.5-flash-lite';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: 'Translate the following song lyrics naturally into Bahasa Indonesia. Preserve line breaks and stanza spacing. Output ONLY the translated lyrics without commentary.' }],
          },
          contents: [{ role: 'user', parts: [{ text }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 1024 },
        }),
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return null;
    const out = parts.filter((p) => p?.text && !p.thought).map((p) => p.text).join('').trim();
    return out || null;
  } catch {
    return null;
  }
}

async function romanizeLyricsPage(text) {
  if (!config.geminiApiKey || !text) return null;
  try {
    const model = config.geminiModel || 'gemini-3.5-flash-lite';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: 'Convert these song lyrics into readable Latin script (Japanese -> Romaji, Korean -> Revised Romanization, Chinese -> Pinyin, keeping any existing English/Latin lines untouched). Preserve exact line breaks and stanza spacing. Output ONLY the romanized lyrics without commentary.',
            }],
          },
          contents: [{ role: 'user', parts: [{ text }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 1536 },
        }),
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return null;
    const out = parts.filter((p) => p?.text && !p.thought).map((p) => p.text).join('').trim();
    return out || null;
  } catch {
    return null;
  }
}

function buildLyricsPayload(session) {
  const totalPages = Math.max(1, session.pages.length);
  const page = Math.min(totalPages - 1, Math.max(0, session.page));
  const mode = session.viewMode || 'original';
  const useTranslated = mode === 'translated' && session.translatedPages?.[page];
  const useRomanized = mode === 'romanized' && session.romanizedPages?.[page];
  const body = useRomanized
    ? session.romanizedPages[page]
    : useTranslated
      ? session.translatedPages[page]
      : session.pages[page];

  const footerParts = [];
  if (session.artist) footerParts.push(session.artist);
  footerParts.push(`Source: ${session.source}`);
  footerParts.push(`Page ${page + 1}/${totalPages}`);
  if (useRomanized) footerParts.push('Romaji / Latin');
  else if (useTranslated) footerParts.push('Translated (ID)');

  const container = buildContainer({
    color: COLORS.BRAND,
    header: `## Lyrics — ${session.title}`,
    sections: [body],
    footer: footerParts.join(' · '),
  });

  const buttons = [
    new ButtonBuilder()
      .setCustomId(`lyrics_page:${session.id}:prev:${Math.max(0, page - 1)}`)
      .setLabel('Prev')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page <= 0),
    new ButtonBuilder()
      .setCustomId('lyrics_ind')
      .setLabel(`${page + 1}/${totalPages}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`lyrics_page:${session.id}:next:${Math.min(totalPages - 1, page + 1)}`)
      .setLabel('Next')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page >= totalPages - 1),
  ];

  const showRomaji = Boolean(config.geminiApiKey) && (hasNonLatinScript(session.pages.join('\n')) || useRomanized);
  if (showRomaji) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`lyrics_rom:${session.id}`)
        .setLabel(useRomanized ? 'Original' : 'Romaji / Latin')
        .setStyle(useRomanized ? ButtonStyle.Primary : ButtonStyle.Secondary)
    );
  }

  if (config.geminiApiKey) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`lyrics_tr:${session.id}`)
        .setLabel(useTranslated ? 'Original' : 'Translate (ID)')
        .setStyle(useTranslated ? ButtonStyle.Primary : ButtonStyle.Secondary)
    );
  }

  return v2Payload({
    container,
    actionRows: [new ActionRowBuilder().addComponents(buttons)],
    ephemeral: true,
  });
}

module.exports = {
  buildLyricsPayload,
  createLyricsSession,
  fetchLyrics,
  getLyricsSession,
  hasNonLatinScript,
  paginateLyrics,
  romanizeLyricsPage,
  stripLrcTimestamps,
  translateLyricsPage,
};
