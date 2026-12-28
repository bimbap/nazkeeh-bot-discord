'use strict';

const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { config } = require('../config');
const { MAX_PLAYLIST_TRACKS, resolvePlatformUrl } = require('./platforms');

const TITLE_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'feat', 'ft', 'official', 'music', 'video', 'audio',
  'lyric', 'lyrics', 'visualizer', 'mv', 'hd', '4k', 'full', 'ver', 'version',
]);

const VARIANT_KEYWORDS = [
  'karaoke', 'instrumental', 'sped up', 'slowed', 'reverb', 'nightcore',
  '8d', 'cover', 'live', 'reaction', 'podcast', '1 hour', '10 hours',
  'loop', 'mashup', 'remix',
];

function buildCookieArgs() {
  if (config.ytdlpCookiesPath && fs.existsSync(config.ytdlpCookiesPath)) {
    return ['--cookies', config.ytdlpCookiesPath];
  }
  return [];
}

function buildYtdlpSearchArgs() {
  return [
    '--no-warnings',
    '--no-cache-dir',
    '--force-ipv4',
    '--js-runtimes', 'node',
    '--add-header', 'Accept-Language: id-ID,id;q=0.9,en-US;q=0.3',
    '--extractor-args', 'youtube:player_client=android,web_embedded,tv,web;lang=ms',
    ...buildCookieArgs(),
  ];
}

function buildYtdlpBaseArgs() {
  return [
    '--no-playlist',
    ...buildYtdlpSearchArgs(),
  ];
}

function isDirectUrl(rawQuery) {
  return /^https?:\/\//i.test(String(rawQuery || '').trim());
}

function isExplicitPlaylistUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const pathname = parsed.pathname.toLowerCase();
  if ((host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') && pathname === '/playlist' && parsed.searchParams.has('list')) {
    return true;
  }
  if ((host === 'soundcloud.com' || host === 'm.soundcloud.com') && /\/sets\/[^/]+/i.test(parsed.pathname)) {
    return true;
  }
  return false;
}

function cleanTrackTitleForSearch(title) {
  return String(title || '')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\|.*$/g, ' ')
    .replace(/\b(official|music|video|mv|audio|lyrics?|lyric|hd|4k|full)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !TITLE_STOPWORDS.has(t));
}

function isTitleReasonableMatch(expectedTitle, candidateTitle) {
  const expected = [...new Set(tokenizeTitle(expectedTitle))];
  const candidate = new Set(tokenizeTitle(candidateTitle));
  if (expected.length === 0 || candidate.size === 0) return false;
  let hits = 0;
  for (const tok of expected) {
    if (candidate.has(tok)) hits += 1;
  }
  const basis = Math.min(expected.length, candidate.size);
  const minHits = basis >= 2 ? 2 : 1;
  return hits >= minHits && hits / basis >= 0.5;
}

function scoreTrackCandidate(expectedTrack, candidate) {
  if (!expectedTrack?.title || !candidate?.title) return -Infinity;
  const candidateCombined = `${candidate.title} ${candidate.uploader || ''}`;
  if (!isTitleReasonableMatch(expectedTrack.title, candidateCombined)) return -Infinity;

  let score = 0;
  const expectedTitleLower = String(expectedTrack.title).toLowerCase();
  const candTitleLower = String(candidate.title).toLowerCase();
  const candUploaderLower = String(candidate.uploader || '').toLowerCase();
  const expectedUploaderLower = String(expectedTrack.uploader || '').toLowerCase();

  const expDur = Number(expectedTrack.durationSec) || 0;
  const candDur = Number(candidate.durationSec) || 0;
  if (expDur > 0 && candDur > 0) {
    const diff = Math.abs(expDur - candDur);
    if (diff <= 10) score += 40;
    else if (diff <= 25) score += 20;
    else if (diff > 180) score -= 80;
  }

  for (const kw of VARIANT_KEYWORDS) {
    const re = new RegExp(`\\b${kw.replace(/\s+/g, '\\s*')}\\b`, 'i');
    if (re.test(candTitleLower) && !re.test(expectedTitleLower)) {
      score -= 35;
    }
  }

  if (
    candUploaderLower.endsWith('- topic') ||
    candUploaderLower.includes('official') ||
    (expectedUploaderLower && candUploaderLower && candUploaderLower.includes(expectedUploaderLower.split(',')[0].trim()))
  ) {
    score += 15;
  }
  if (/\bofficial\s+audio\b|\baudio\b/i.test(candTitleLower)) {
    score += 10;
  }

  return score;
}

function runCommandJson(binary, args, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Track lookup timed out. Please try again.'));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      clearTimeout(timer);
      if (error.code === 'ENOENT') {
        reject(new Error(`Missing "${binary}" binary. Install yt-dlp on the host to enable /play.`));
        return;
      }
      reject(error);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const detail = stderr.trim().split('\n').slice(-1)[0] || `exit code ${code}`;
        reject(new Error(`yt-dlp failed: ${detail}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error('Could not parse track metadata from yt-dlp output.'));
      }
    });
  });
}

async function fetchTrackInfo(target, rawQuery, requestedBy, source) {
  const args = [
    '--dump-single-json',
    '--skip-download',
    ...buildYtdlpBaseArgs(),
    target,
  ];

  const data = await runCommandJson(config.ytdlpPath, args);
  const entry = Array.isArray(data.entries) ? data.entries[0] : data;

  if (!entry || (!entry.webpage_url && !entry.url)) {
    throw new Error('No playable track found for that query.');
  }

  return {
    title: entry.title || 'Unknown Title',
    webpageUrl: entry.webpage_url || entry.original_url || rawQuery,
    originalQuery: rawQuery,
    durationSec: Number(entry.duration) || 0,
    thumbnail: entry.thumbnail || null,
    requestedBy,
    source,
  };
}

function normalizeSearchEntry(entry, rawQuery, requestedBy, source) {
  if (!entry || entry._type === 'playlist') return null;

  const candidateUrl = entry.webpage_url || entry.original_url || entry.url || '';
  let webpageUrl = '';
  if (/^https?:\/\//i.test(candidateUrl)) {
    webpageUrl = candidateUrl;
  } else if (source === 'youtube') {
    const id = entry.id || (typeof entry.url === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(entry.url) ? entry.url : '');
    if (id) webpageUrl = `https://www.youtube.com/watch?v=${id}`;
  }

  if (!webpageUrl || /\/(channel|c|user|playlist)\b|\/@/i.test(webpageUrl)) {
    return null;
  }

  const thumbnails = Array.isArray(entry.thumbnails) ? entry.thumbnails : [];
  const lastThumb = thumbnails.length > 0 ? thumbnails[thumbnails.length - 1]?.url || null : null;

  return {
    title: entry.title || 'Unknown Title',
    webpageUrl,
    originalQuery: rawQuery,
    durationSec: Number(entry.duration) || 0,
    thumbnail: entry.thumbnail || lastThumb || null,
    uploader: entry.channel || entry.uploader || entry.creator || '',
    requestedBy,
    source,
  };
}

async function fetchSearchResults(target, rawQuery, requestedBy, source, limit = 5) {
  const args = [
    '--flat-playlist',
    '--dump-single-json',
    '--skip-download',
    ...buildYtdlpSearchArgs(),
    target,
  ];

  const data = await runCommandJson(config.ytdlpPath, args);
  const rawEntries = Array.isArray(data.entries) ? data.entries : [data];
  const tracks = rawEntries
    .map((entry) => normalizeSearchEntry(entry, rawQuery, requestedBy, source))
    .filter(Boolean)
    .slice(0, limit);

  if (tracks.length === 0) {
    throw new Error('No playable tracks found for that query.');
  }
  return tracks;
}

async function fetchPlaylistTracks(url, rawQuery, requestedBy, source, limit = MAX_PLAYLIST_TRACKS) {
  const args = [
    '--flat-playlist',
    '--dump-single-json',
    '--skip-download',
    '--playlist-end', String(Math.max(1, Math.min(MAX_PLAYLIST_TRACKS, Math.floor(Number(limit) || MAX_PLAYLIST_TRACKS)))),
    ...buildYtdlpSearchArgs(),
    url,
  ];
  const data = await runCommandJson(config.ytdlpPath, args, 35_000);
  const rawEntries = Array.isArray(data?.entries) ? data.entries : [];
  const normSource = source === 'YT Music' || source === 'YouTube' ? 'youtube' : source;
  const tracks = rawEntries
    .map((entry) => normalizeSearchEntry(entry, rawQuery, requestedBy, normSource))
    .filter(Boolean)
    .slice(0, limit);
  if (tracks.length === 0) {
    throw new Error('No playable tracks found in that playlist.');
  }
  return {
    playlistName: data?.title || 'Playlist',
    tracks,
  };
}

async function searchDeezer(query, requestedBy, limit = 25) {
  const res = await fetch(
    `https://api.deezer.com/search?limit=${Math.min(25, limit)}&q=${encodeURIComponent(query)}`,
    { signal: AbortSignal.timeout(8_000) }
  );
  if (!res.ok) throw new Error(`Deezer search HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data?.data) ? data.data : [];
  const tracks = list
    .filter((item) => item?.title && item?.artist?.name)
    .map((item) => ({
      title: `${item.artist.name} - ${item.title}`,
      webpageUrl: item.link || 'https://www.deezer.com',
      originalQuery: query,
      searchQuery: `${item.artist.name} ${item.title}`,
      durationSec: Number(item.duration) || 0,
      thumbnail: item.album?.cover_medium || item.album?.cover || null,
      uploader: item.artist.name,
      requestedBy,
      source: 'deezer',
      lazyResolve: true,
    }));
  if (tracks.length === 0) throw new Error('No tracks found on Deezer.');
  return tracks;
}

async function searchAppleMusic(query, requestedBy, limit = 25) {
  const res = await fetch(
    `https://itunes.apple.com/search?media=music&entity=song&limit=${Math.min(25, limit)}&term=${encodeURIComponent(query)}`,
    { signal: AbortSignal.timeout(8_000) }
  );
  if (!res.ok) throw new Error(`Apple Music search HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data?.results) ? data.results : [];
  const tracks = list
    .filter((item) => item?.trackName && item?.artistName)
    .map((item) => ({
      title: `${item.artistName} - ${item.trackName}`,
      webpageUrl: item.trackViewUrl || 'https://music.apple.com',
      originalQuery: query,
      searchQuery: `${item.artistName} ${item.trackName}`,
      durationSec: Math.round((Number(item.trackTimeMillis) || 0) / 1000),
      thumbnail: item.artworkUrl100 ? item.artworkUrl100.replace('100x100', '300x300') : null,
      uploader: item.artistName,
      requestedBy,
      source: 'apple',
      lazyResolve: true,
    }));
  if (tracks.length === 0) throw new Error('No tracks found on Apple Music.');
  return tracks;
}

async function searchTracks(rawQuery, requestedBy, limit = 25, platform = 'youtube') {
  const query = String(rawQuery || '').trim();
  const count = Math.min(25, Math.max(1, Math.floor(Number(limit) || 25)));

  if (!query) {
    throw new Error('Provide a song title or URL.');
  }
  if (isDirectUrl(query)) {
    const resolved = await resolvePlatformUrl(query, requestedBy);
    if (!resolved.native) return resolved.tracks;
    return [await fetchTrackInfo(resolved.url, query, requestedBy, resolved.source)];
  }

  if (platform === 'soundcloud') {
    return fetchSearchResults(`scsearch${count}:${query}`, query, requestedBy, 'soundcloud', count);
  }
  if (platform === 'ytmusic') {
    return fetchSearchResults(`ytsearch${count}:${query} official audio`, query, requestedBy, 'ytmusic', count);
  }
  if (platform === 'deezer') {
    return searchDeezer(query, requestedBy, count);
  }
  if (platform === 'apple') {
    return searchAppleMusic(query, requestedBy, count);
  }

  try {
    return await fetchSearchResults(`ytsearch${count}:${query}`, query, requestedBy, 'youtube', count);
  } catch (ytError) {
    console.warn(`[music] YouTube search failed (${ytError.message}); retrying on SoundCloud...`);
    return fetchSearchResults(`scsearch${count}:${query}`, query, requestedBy, 'soundcloud', count);
  }
}

async function resolveBestStreamCandidates(track) {
  const query = track.searchQuery || track.originalQuery || track.title;
  const pickRanked = (entries) => {
    const seen = new Set();
    return entries
      .map((cand) => ({ cand, score: scoreTrackCandidate(track, cand) }))
      .filter((x) => x.score > -Infinity && x.cand?.webpageUrl)
      .sort((a, b) => b.score - a.score)
      .filter((x) => {
        if (seen.has(x.cand.webpageUrl)) return false;
        seen.add(x.cand.webpageUrl);
        return true;
      })
      .slice(0, 3)
      .map((x) => x.cand);
  };

  let ranked = [];
  for (const searchTarget of [`ytsearch5:${query} audio`, `ytsearch5:${query}`]) {
    try {
      const results = await fetchSearchResults(searchTarget, query, track.requestedBy, 'youtube', 5);
      ranked = pickRanked(results);
      if (ranked.length > 0) break;
    } catch {
      // try next YouTube query variant
    }
  }

  if (ranked.length === 0) {
    try {
      const scResults = await fetchSearchResults(`scsearch5:${query}`, query, track.requestedBy, 'soundcloud', 5);
      ranked = pickRanked(scResults);
    } catch {
      // handled below
    }
  }

  if (ranked.length === 0) {
    throw new Error(`No accurate audio match found for "${track.title}".`);
  }

  const [best, ...rest] = ranked;
  track.streamUrl = best.webpageUrl;
  track._altStreamUrls = rest.map((c) => c.webpageUrl);
  track.fallbackQuery = query;
  if (!track.durationSec && best.durationSec) track.durationSec = best.durationSec;
  if (!track.thumbnail && best.thumbnail) track.thumbnail = best.thumbnail;
  return track;
}

async function resolveLazyStream(track) {
  if (!track || !track.lazyResolve || track.streamUrl) return track;
  return resolveBestStreamCandidates(track);
}

async function resolveTrack(rawQuery, requestedBy) {
  if (isDirectUrl(rawQuery)) {
    return fetchTrackInfo(rawQuery, rawQuery, requestedBy, 'direct');
  }

  try {
    return await fetchTrackInfo(`ytsearch1:${rawQuery}`, rawQuery, requestedBy, 'youtube');
  } catch (ytError) {
    console.warn(`[music] YouTube lookup failed (${ytError.message}); retrying on SoundCloud...`);
    return fetchTrackInfo(`scsearch1:${rawQuery}`, rawQuery, requestedBy, 'soundcloud');
  }
}

async function findRelatedTrack(lastTrack, playedUrls = new Set()) {
  if (!lastTrack || !lastTrack.title) return null;
  const cleaned = cleanTrackTitleForSearch(lastTrack.title);
  if (!cleaned) return null;

  const uploader = String(lastTrack.uploader || '').trim();
  const hasUploader = uploader && cleaned.toLowerCase().includes(uploader.toLowerCase());
  const query = uploader && !hasUploader ? `${cleaned} ${uploader}` : `${cleaned} mix`;

  const candidates = await searchTracks(query, 'Autoplay', 10);
  const prevTitle = cleanTrackTitleForSearch(lastTrack.title).toLowerCase();
  const filtered = candidates.filter((t) => {
    if (!t || !t.webpageUrl || playedUrls.has(t.webpageUrl)) return false;
    const normTitle = cleanTrackTitleForSearch(t.title).toLowerCase();
    if (normTitle && normTitle === prevTitle) return false;
    return true;
  });

  if (filtered.length === 0) return null;
  const shortEnough = filtered.filter((t) => t.durationSec === 0 || t.durationSec <= 900);
  const pool = (shortEnough.length > 0 ? shortEnough : filtered).slice(0, 3);
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  return { ...chosen, requestedBy: 'Autoplay', isAutoplay: true };
}

function extractDirectStreamUrl(webpageUrl, timeoutMs = 15_000) {
  return new Promise((resolve) => {
    if (!webpageUrl || !/^https?:\/\//i.test(String(webpageUrl))) {
      resolve(null);
      return;
    }
    const child = spawn(
      config.ytdlpPath,
      [
        '-f', 'bestaudio[acodec=opus]/bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio/best',
        '-g',
        '--no-playlist',
        ...buildYtdlpSearchArgs(),
        webpageUrl,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let stdout = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      resolve(null);
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        resolve(null);
        return;
      }
      const line = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => /^https?:\/\//i.test(l));
      resolve(line || null);
    });
  });
}

module.exports = {
  buildCookieArgs,
  buildYtdlpBaseArgs,
  buildYtdlpSearchArgs,
  cleanTrackTitleForSearch,
  extractDirectStreamUrl,
  fetchPlaylistTracks,
  fetchSearchResults,
  fetchTrackInfo,
  findRelatedTrack,
  isDirectUrl,
  isExplicitPlaylistUrl,
  isTitleReasonableMatch,
  normalizeSearchEntry,
  resolveBestStreamCandidates,
  resolveLazyStream,
  resolveTrack,
  runCommandJson,
  scoreTrackCandidate,
  searchAppleMusic,
  searchDeezer,
  searchTracks,
  tokenizeTitle,
};
