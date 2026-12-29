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

const YTM_CONTEXT = {
  client: { clientName: 'WEB_REMIX', clientVersion: '1.20241201.01.00', hl: 'ja', gl: 'JP' },
};

function extractYoutubeVideoId(url) {
  const s = String(url || '').trim();
  if (!s) return null;
  const m = s.match(/(?:youtube\.com\/watch\?.*?\bv=|music\.youtube\.com\/watch\?.*?\bv=|youtu\.be\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/i);
  return m ? m[1] : null;
}

function buildLyricsSearchCandidates(rawQuery) {
  const raw = String(rawQuery || '').trim();
  if (!raw) return [];
  const cleaned = cleanTrackTitleForSearch(raw) || raw;
  const out = [];
  const add = (val) => {
    const v = String(val || '').replace(/\s+/g, ' ').trim();
    if (v && !out.includes(v)) out.push(v);
  };

  add(cleaned);

  const quotedTitle = raw.match(/[「『]([^」』]+)[」』]/)?.[1]?.trim() || null;
  const coverArtist = raw.match(/[([]\s*([^()[\]]+?)\s+cover\s*[)\]]/i)?.[1]?.trim()
    || raw.match(/\bcovered\s+by\s+([^()[\]|/]+)/i)?.[1]?.trim()
    || null;
  const mainArtist = raw
    .replace(/[「『][^」』]+[」』]/g, ' ')
    .replace(/[([]\s*[^()[\]]*?[)\]]/g, ' ')
    .replace(/\bfeat\.?\s*\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (quotedTitle && coverArtist) add(`${coverArtist} ${quotedTitle}`);
  if (quotedTitle && mainArtist) add(`${mainArtist} ${quotedTitle}`);
  if (quotedTitle) add(quotedTitle);
  if (coverArtist && !quotedTitle) add(`${coverArtist} ${cleaned}`);

  return out.slice(0, 5);
}

async function ytmPost(endpoint, body) {
  const res = await fetch(`https://music.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      Origin: 'https://music.youtube.com',
    },
    body: JSON.stringify({ context: YTM_CONTEXT, ...body }),
    signal: AbortSignal.timeout(7_000),
  });
  if (!res.ok) return null;
  return res.json().catch(() => null);
}

async function fetchYoutubeMusicLyricsByVideoId(videoId) {
  if (!videoId) return null;
  try {
    const next = await ytmPost('next', { videoId });
    if (!next) return null;
    const browseId = JSON.stringify(next).match(/"browseId":"(MPLYt[^"]+)"/)?.[1];
    if (!browseId) return null;
    const br = await ytmPost('browse', { browseId });
    const text = br?.contents?.sectionListRenderer?.contents?.[0]?.musicDescriptionShelfRenderer?.description?.runs
      ?.map((r) => r.text)
      .join('')
      .trim();
    return text && text.length >= 40 ? text : null;
  } catch {
    return null;
  }
}

async function searchYoutubeMusicVideoIds(query) {
  try {
    const data = await ytmPost('search', { query });
    if (!data) return [];
    const vids = [...new Set([...JSON.stringify(data).matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)].map((m) => m[1]))];
    return vids.slice(0, 3);
  } catch {
    return [];
  }
}

async function fetchNeteaseLyrics(query) {
  try {
    const sr = await fetch(
      `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(query)}&type=1&limit=3`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Referer: 'https://music.163.com/',
        },
        signal: AbortSignal.timeout(6_000),
      }
    );
    if (!sr.ok) return null;
    const sd = await sr.json().catch(() => null);
    const songs = (sd?.result?.songs || []).slice(0, 2);
    for (const song of songs) {
      if (!song?.id) continue;
      const lr = await fetch(
        `https://music.163.com/api/song/lyric?id=${song.id}&lv=1`,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Referer: 'https://music.163.com/',
          },
          signal: AbortSignal.timeout(5_000),
        }
      );
      if (!lr.ok) continue;
      const ld = await lr.json().catch(() => null);
      const rawLrc = ld?.lrc?.lyric || '';
      const stripped = stripLrcTimestamps(rawLrc);
      if (stripped && stripped.length >= 40) {
        return {
          title: song.name || query,
          artist: song.ar?.[0]?.name || '',
          source: 'NetEase',
          pages: paginateLyrics(stripped),
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchLyrics(rawQuery, durationSec = 0, { trackUrl = null } = {}) {
  const candidates = buildLyricsSearchCandidates(rawQuery);
  if (candidates.length === 0) return null;
  const cleaned = candidates[0];
  const hasSpecificArtist = /[([]\s*[^()[\]]+?\s+cover\s*[)\]]/i.test(String(rawQuery || ''));

  // Tier 1: Direct YouTube Music lyrics via active videoId (most accurate for JP/KR/covers)
  const directVid = extractYoutubeVideoId(trackUrl);
  if (directVid) {
    const ytmText = await fetchYoutubeMusicLyricsByVideoId(directVid);
    if (ytmText) {
      return {
        title: cleaned,
        artist: '',
        source: 'YouTube Music',
        pages: paginateLyrics(ytmText),
      };
    }
  }

  // Tier 2: LRCLIB multi-candidate search (closest duration)
  let weakLrclibMatch = null;
  for (const query of candidates) {
    try {
      const res = await fetch(
        `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`,
        {
          headers: { 'User-Agent': 'NazkeehGuard/3.34 (Discord Bot)' },
          signal: AbortSignal.timeout(7_000),
        }
      );
      if (!res.ok) continue;
      const list = await res.json();
      const hits = (Array.isArray(list) ? list : []).filter(
        (item) => (item.plainLyrics && item.plainLyrics.trim()) || (item.syncedLyrics && item.syncedLyrics.trim())
      );
      if (hits.length === 0) continue;

      let best = hits[0];
      if (durationSec > 0) {
        let bestDiff = Math.abs((Number(best.duration) || 0) - durationSec);
        for (const item of hits.slice(1)) {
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
      const entry = {
        title: best.trackName || query,
        artist: best.artistName || '',
        source: 'LRCLIB',
        pages: paginateLyrics(lyricsText),
      };
      // If cover artist is known and this hit came from bare single-title query, hold as weak fallback
      if (hasSpecificArtist && candidates.length > 1 && query === candidates[candidates.length - 1] && !query.includes(' ')) {
        weakLrclibMatch = entry;
        continue;
      }
      return entry;
    } catch {
      // Continue to next candidate
    }
  }

  // Tier 3: YouTube Music Innertube search
  for (const query of candidates.slice(0, 2)) {
    const vids = await searchYoutubeMusicVideoIds(query);
    for (const vid of vids) {
      const ytmText = await fetchYoutubeMusicLyricsByVideoId(vid);
      if (ytmText) {
        return {
          title: cleaned,
          artist: '',
          source: 'YouTube Music',
          pages: paginateLyrics(ytmText),
        };
      }
    }
  }

  // Tier 4: NetEase Cloud Music -> lyrics.ovh -> weak LRCLIB fallback
  for (const query of candidates.slice(0, 2)) {
    const neHit = await fetchNeteaseLyrics(query);
    if (neHit) return neHit;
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
      // Fall through
    }
  }

  return weakLrclibMatch;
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
  buildLyricsSearchCandidates,
  createLyricsSession,
  extractYoutubeVideoId,
  fetchLyrics,
  getLyricsSession,
  hasNonLatinScript,
  paginateLyrics,
  romanizeLyricsPage,
  stripLrcTimestamps,
  translateLyricsPage,
};
