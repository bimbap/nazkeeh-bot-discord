'use strict';

const fs = require('node:fs');
const { spawn } = require('node:child_process');
const {
  AudioPlayerStatus,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
} = require('@discordjs/voice');
const ffmpegPath = require('ffmpeg-static');
const { config } = require('../config');
const { setMusicRequestChannel } = require('../db/repository');
const { getCachedGuildSettings, invalidateChatterCache } = require('../social/cache');
const { MAX_PLAYLIST_TRACKS, resolvePlatformUrl } = require('./platforms');
const {
  isLavalinkReady,
  joinLavalinkVoice,
  leaveLavalinkVoice,
  resolveLavalinkTrack,
} = require('./lavalink');
const {
  buildIdleConfirmPayload,
  buildLiveNowPlayingPayload,
  buildPlaybackEndedPayload,
  buildQueueFinishedPayload,
  buildRequestChannelIdlePayload,
} = require('../features/musicUi');
const {
  generateVoiceKickMessage,
  generateVoiceMoveMessage,
  generateVoiceMuteMessage,
  generateVoiceUnmuteMessage,
} = require('../social/persona');

const PROGRESS_TICK_MS = 6_000;
const queues = new Map();

function buildYtdlpBaseArgs() {
  return [
    '--no-playlist',
    ...buildYtdlpSearchArgs(),
  ];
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
  const path = parsed.pathname.toLowerCase();
  if ((host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') && path === '/playlist' && parsed.searchParams.has('list')) {
    return true;
  }
  if ((host === 'soundcloud.com' || host === 'm.soundcloud.com') && /\/sets\/[^/]+/i.test(parsed.pathname)) {
    return true;
  }
  return false;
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

function cleanTrackTitleForSearch(title) {
  return String(title || '')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\|.*$/g, ' ')
    .replace(/\b(official|music|video|mv|audio|lyrics?|lyric|hd|4k|full)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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

function buildCookieArgs() {
  if (config.ytdlpCookiesPath && fs.existsSync(config.ytdlpCookiesPath)) {
    return ['--cookies', config.ytdlpCookiesPath];
  }
  return [];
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

const VARIANT_KEYWORDS = [
  'karaoke', 'instrumental', 'sped up', 'slowed', 'reverb', 'nightcore',
  '8d', 'cover', 'live', 'reaction', 'podcast', '1 hour', '10 hours',
  'loop', 'mashup', 'remix',
];

function scoreTrackCandidate(expectedTrack, candidate) {
  if (!expectedTrack?.title || !candidate?.title) return -Infinity;
  const candidateCombined = `${candidate.title} ${candidate.uploader || ''}`;
  if (!isTitleReasonableMatch(expectedTrack.title, candidateCombined)) return -Infinity;

  let score = 0;
  const expectedTitleLower = String(expectedTrack.title).toLowerCase();
  const candTitleLower = String(candidate.title).toLowerCase();
  const candUploaderLower = String(candidate.uploader || '').toLowerCase();
  const expectedUploaderLower = String(expectedTrack.uploader || '').toLowerCase();

  // Duration closeness check when both durations are known
  const expDur = Number(expectedTrack.durationSec) || 0;
  const candDur = Number(candidate.durationSec) || 0;
  if (expDur > 0 && candDur > 0) {
    const diff = Math.abs(expDur - candDur);
    if (diff <= 10) score += 40;
    else if (diff <= 25) score += 20;
    else if (diff <= 60) score += 0;
    else if (diff > 180) score -= 80;
  }

  // Penalize unwanted variants not requested by the original track title
  for (const kw of VARIANT_KEYWORDS) {
    const re = new RegExp(`\\b${kw.replace(/\s+/g, '\\s*')}\\b`, 'i');
    if (re.test(candTitleLower) && !re.test(expectedTitleLower)) {
      score -= 35;
    }
  }

  // Positive signals for official / matching artist uploads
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

function killActiveProcesses(queue) {
  try {
    queue.activeResource?.playStream?.destroy?.();
  } catch {
    // Ignore stream destroy errors
  }
  queue.activeResource = null;

  for (const proc of queue.activeProcs) {
    if (!proc) continue;
    try {
      proc.stdout?.unpipe?.();
      proc.stdout?.destroy?.();
      proc.stdin?.destroy?.();
    } catch {
      // Ignore stream cleanup errors
    }
    if (!proc.killed) {
      try {
        if (process.platform !== 'win32' && proc.pid) {
          process.kill(-proc.pid, 'SIGKILL');
        } else {
          proc.kill('SIGKILL');
        }
      } catch {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore already-exited child processes
        }
      }
    }
  }
  queue.activeProcs = [];
}

function ensureSubscribed(queue) {
  if (!queue || queue.engine !== 'local' || !queue.connection || !queue.player) return;
  if (queue.connection.state?.status === VoiceConnectionStatus.Destroyed) return;
  if (queue.connection.state?.subscription?.player !== queue.player) {
    queue.subscription = queue.connection.subscribe(queue.player);
  }
}

function purgeMessage(msg) {
  if (msg && typeof msg.delete === 'function') {
    msg.delete().catch(() => {});
  }
}

function clearIdleTimer(queue, { resetExtension = false, keepPrompt = false } = {}) {
  if (queue.idleTimer) {
    clearTimeout(queue.idleTimer);
    queue.idleTimer = null;
  }
  queue.idleStage = 'none';
  if (!keepPrompt && queue.idlePromptMessage) {
    purgeMessage(queue.idlePromptMessage);
    queue.idlePromptMessage = null;
  }
  if (resetExtension) {
    queue.idleExtended = false;
  }
}

function stopProgressTicker(queue) {
  if (queue?.progressTimer) {
    clearInterval(queue.progressTimer);
    queue.progressTimer = null;
  }
}

function getElapsedSec(queue) {
  if (!queue) return 0;
  if (queue.engine === 'lavalink') {
    const pos = Number(queue.lavalinkPlayer?.position) || 0;
    if (pos > 0) return Math.floor(pos / 1000);
    if (queue.lavalinkStartedAt && !queue.lavalinkPaused) {
      return Math.max(0, Math.floor((Date.now() - queue.lavalinkStartedAt) / 1000));
    }
    return 0;
  }
  return Math.floor((queue.activeResource?.playbackDuration || 0) / 1000);
}

function isQueuePaused(queue) {
  if (!queue) return false;
  if (queue.engine === 'lavalink') return Boolean(queue.lavalinkPaused);
  return queue.player?.state?.status === AudioPlayerStatus.Paused;
}

function updateLavalinkPlayerShim(queue) {
  if (!queue || queue.engine !== 'lavalink') return;
  queue.player = {
    state: {
      status: queue.lavalinkPaused
        ? AudioPlayerStatus.Paused
        : queue.current
          ? AudioPlayerStatus.Playing
          : AudioPlayerStatus.Idle,
    },
  };
}

const TITLE_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'feat', 'ft', 'official', 'music', 'video', 'audio',
  'lyric', 'lyrics', 'visualizer', 'mv', 'hd', '4k', 'full', 'ver', 'version',
]);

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

function applyLocalVolume(resource, percent) {
  if (!resource?.volume) return;
  const clamped = Math.min(150, Math.max(1, Number(percent) || 50));
  // Calibrated headroom: 100% = 0.50 linear (-6dB), 150% = ~0.86 (never clips 1.0)
  const gain = Math.min(0.9, Math.pow(clamped / 100, 1.35) * 0.5);
  resource.volume.setVolume(gain);
}

function startProgressTicker(queue) {
  stopProgressTicker(queue);
  if (!queue || queue.destroying) return;
  queue.progressTimer = setInterval(() => {
    if (queue.destroying || !queue.current) {
      stopProgressTicker(queue);
      return;
    }
    if (queue.engine === 'lavalink') {
      if (queue.lavalinkPaused) {
        stopProgressTicker(queue);
        return;
      }
    } else {
      const status = queue.player?.state?.status;
      if (status === AudioPlayerStatus.Idle || status === AudioPlayerStatus.Paused) {
        stopProgressTicker(queue);
        return;
      }
      if (status !== AudioPlayerStatus.Playing) {
        return;
      }
    }
    const elapsedSec = getElapsedSec(queue);
    if (elapsedSec === queue.lastTickElapsedSec) return;
    queue.lastTickElapsedSec = elapsedSec;
    void syncNowPlayingMessage(queue.guildId);
  }, PROGRESS_TICK_MS);
  queue.progressTimer.unref?.();
}

function recordPlayedUrl(queue, url) {
  if (!queue || !url) return;
  queue.playedUrls.add(url);
  while (queue.playedUrls.size > 50) {
    const oldest = queue.playedUrls.values().next().value;
    if (!oldest) break;
    queue.playedUrls.delete(oldest);
  }
}

function recordPlayedHistory(queue, track) {
  if (!queue || !track || !track.title) return;
  if (!Array.isArray(queue.history)) queue.history = [];
  if (queue.history[0]?.webpageUrl && queue.history[0].webpageUrl === track.webpageUrl && queue.loopMode === 'track') {
    return;
  }
  queue.history.unshift({
    title: track.title,
    webpageUrl: track.webpageUrl,
    durationSec: Number(track.durationSec) || 0,
    requestedBy: track.requestedBy || 'Member',
    source: track.source || 'youtube',
  });
  if (queue.history.length > 10) {
    queue.history.length = 10;
  }
}

function bindPersistentCard(guildId, message) {
  const queue = queues.get(guildId);
  if (!queue || !message) return;
  queue.persistentCardMessage = message;
  queue.nowPlayingMessage = message;
}

function unbindPersistentCard(guildId) {
  const queue = queues.get(guildId);
  if (!queue) return;
  queue.persistentCardMessage = null;
}

async function resolvePersistentCard(guild, settings) {
  if (!guild || !settings?.music_channel_id) return null;
  const channel =
    guild.channels.cache.get(settings.music_channel_id) ||
    (await guild.channels.fetch(settings.music_channel_id).catch(() => null));
  if (!channel || !channel.isTextBased()) return null;

  if (settings.music_channel_message_id) {
    const existing = await channel.messages.fetch(settings.music_channel_message_id).catch(() => null);
    if (existing) return existing;
  }

  const freshMsg = await channel.send(buildRequestChannelIdlePayload()).catch(() => null);
  if (freshMsg) {
    await setMusicRequestChannel(guild.id, channel.id, freshMsg.id).catch(() => {});
    invalidateChatterCache(guild.id);
  }
  return freshMsg;
}

function setNowPlayingMessage(guildId, message) {
  const queue = queues.get(guildId);
  if (!queue || !message) return;
  if (queue.persistentCardMessage) {
    queue.nowPlayingMessage = queue.persistentCardMessage;
    return;
  }
  if (queue.nowPlayingMessage && queue.nowPlayingMessage.id !== message.id) {
    purgeMessage(queue.nowPlayingMessage);
  }
  queue.nowPlayingMessage = message;
}

async function syncNowPlayingMessage(guildId, overridePayload = null) {
  const queue = queues.get(guildId);
  if (!queue || !queue.nowPlayingMessage || typeof queue.nowPlayingMessage.edit !== 'function') return;
  if (!overridePayload && !queue.current) return;

  const paused = isQueuePaused(queue);
  const payload =
    overridePayload ||
    buildLiveNowPlayingPayload({ queue, guild: queue.guild, paused });
  await queue.nowPlayingMessage.edit(payload).catch((err) => {
    if (err?.code === 10008 && !queue.persistentCardMessage) {
      queue.nowPlayingMessage = null;
      return;
    }
    console.warn(`[music:${guildId}] Card edit failed:`, err.message);
  });
}

function scheduleIdleDisconnect(queue, reason = 'Inactive.') {
  clearIdleTimer(queue, { keepPrompt: false });
  queue.idleReason = reason;

  if (queue.idleExtended) {
    queue.idleStage = 'extended';
    queue.idleTimer = setTimeout(() => {
      destroyQueue(queue.guildId, 'Disconnected after 10-minute extension.', { purgeCard: true });
    }, config.musicIdleExtendMs);
    return;
  }

  queue.idleStage = 'waiting_prompt';
  queue.idleTimer = setTimeout(async () => {
    if (queue.destroying || !queues.has(queue.guildId)) return;

    queue.idleStage = 'waiting_confirm';
    const leaveTs = Math.floor((Date.now() + config.musicIdleGraceMs) / 1000);
    if (queue.textChannel && typeof queue.textChannel.send === 'function') {
      const promptMsg = await queue.textChannel
        .send(buildIdleConfirmPayload(queue.guildId, leaveTs))
        .catch(() => null);
      if (promptMsg && !queue.destroying && queue.idleStage === 'waiting_confirm') {
        queue.idlePromptMessage = promptMsg;
      } else if (promptMsg) {
        purgeMessage(promptMsg);
      }
    }

    queue.idleTimer = setTimeout(() => {
      if (queue.destroying || !queues.has(queue.guildId)) return;
      destroyQueue(queue.guildId, 'Disconnected after 5 minutes idle.', { purgeCard: true });
    }, config.musicIdleGraceMs);
  }, config.musicIdlePromptMs);
}

function extendIdleSession(guildId) {
  const queue = queues.get(guildId);
  if (!queue || queue.destroying) {
    return { ok: false, error: 'No active voice session.' };
  }
  if (queue.idleExtended) {
    return { ok: false, error: 'Already extended once. No further extensions available.' };
  }

  clearIdleTimer(queue, { keepPrompt: true });
  queue.idleExtended = true;
  queue.idleStage = 'extended';
  const leaveTs = Math.floor((Date.now() + config.musicIdleExtendMs) / 1000);
  queue.idleTimer = setTimeout(() => {
    destroyQueue(queue.guildId, 'Disconnected after 10-minute extension.', { purgeCard: true });
  }, config.musicIdleExtendMs);
  return { ok: true, leaveTs };
}

function pauseIdleForTts(guildId) {
  const queue = queues.get(guildId);
  if (!queue || queue.destroying) return false;
  clearIdleTimer(queue);
  return true;
}

function resumeIdleAfterTts(guildId) {
  const queue = queues.get(guildId);
  if (!queue || queue.destroying || queue.current) return false;
  try {
    ensureSubscribed(queue);
  } catch {
    // Ignore re-subscribe errors during teardown
  }
  scheduleIdleDisconnect(queue, 'Inactive for 5 minutes.');
  return true;
}

function destroyQueue(guildId, reason = 'Disconnected.', { purgeCard = false, keepConnection = false } = {}) {
  const queue = queues.get(guildId);
  if (!queue) return false;

  console.log(`[music:${guildId}] destroyQueue reason="${reason}" keepConn=${Boolean(keepConnection)}`);
  queue.destroying = true;
  stopProgressTicker(queue);
  const promptMsg = queue.idlePromptMessage;
  queue.idlePromptMessage = null;
  const persistentMsg = queue.persistentCardMessage;
  queue.persistentCardMessage = null;
  const cardMsg = queue.nowPlayingMessage;
  queue.nowPlayingMessage = null;
  clearIdleTimer(queue, { resetExtension: true, keepPrompt: true });
  queue.tracks = [];
  queue.current = null;
  killActiveProcesses(queue);

  purgeMessage(promptMsg);
  if (persistentMsg && typeof persistentMsg.edit === 'function') {
    persistentMsg.edit(buildRequestChannelIdlePayload()).catch(() => {});
  } else if (purgeCard) {
    purgeMessage(cardMsg);
  } else if (cardMsg && typeof cardMsg.edit === 'function') {
    cardMsg.edit(buildPlaybackEndedPayload(reason)).catch(() => {});
  }

  if (queue.engine === 'lavalink') {
    queue.lavalinkPlayer?.stopTrack?.().catch(() => {});
    queue.lavalinkPlayer = null;
    queue.lavalinkPaused = false;
    queue.lavalinkStartedAt = 0;
    void leaveLavalinkVoice(guildId);
  } else {
    try {
      queue.subscription?.unsubscribe?.();
    } catch {
      // Ignore unsubscribe errors during teardown
    }
    queue.subscription = null;

    try {
      queue.player?.removeAllListeners?.();
      queue.player?.stop?.(true);
    } catch {
      // Ignore stop errors during teardown
    }

    try {
      if (!keepConnection && queue.connection && queue.connection.state.status !== VoiceConnectionStatus.Destroyed) {
        queue.connection.destroy();
      }
    } catch {
      // Ignore already-destroyed connections
    }
  }

  if (!keepConnection) {
    try {
      const { stopTtsSession } = require('../features/tts');
      stopTtsSession(guildId);
    } catch {
      // Ignore if TTS module not loaded
    }
  }

  queues.delete(guildId);
  return true;
}

function resolveFfmpegBinary() {
  if (ffmpegPath && fs.existsSync(ffmpegPath)) {
    return ffmpegPath;
  }
  return 'ffmpeg';
}

function createAudioStream(queue, track, gen = queue.streamGen) {
  const ffmpegBinary = resolveFfmpegBinary();

  const ytdlp = spawn(
    config.ytdlpPath,
    [
      '-f', 'bestaudio[acodec=opus]/bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio/best',
      '--retries', '0',
      '--fragment-retries', '0',
      '--no-continue',
      '--no-part',
      '-o', '-',
      ...buildYtdlpBaseArgs(),
      track.streamUrl || track.webpageUrl,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' }
  );

  const ffmpeg = spawn(
    ffmpegBinary,
    [
      '-loglevel', 'error',
      '-i', 'pipe:0',
      '-vn',
      '-af', 'highpass=f=20,volume=-6dB',
      '-ar', '48000',
      '-ac', '2',
      '-f', 's16le',
      'pipe:1',
    ],
    { stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' }
  );
  console.log(
    `[music:${queue.guildId}] [gen=${gen}] start title="${track.title}" url=${track.streamUrl || track.webpageUrl} ytdlpPid=${ytdlp.pid} ffmpegPid=${ffmpeg.pid}`
  );

  let ytdlpErr = '';
  let ffmpegErr = '';

  ytdlp.stderr.on('data', (chunk) => {
    ytdlpErr += chunk.toString();
    if (ytdlpErr.length > 2000) ytdlpErr = ytdlpErr.slice(-2000);
  });
  ffmpeg.stderr.on('data', (chunk) => {
    ffmpegErr += chunk.toString();
    if (ffmpegErr.length > 2000) ffmpegErr = ffmpegErr.slice(-2000);
  });

  ytdlp.on('error', (error) => {
    if (gen !== queue.streamGen || queue.destroying) return;
    console.error(`[music:${queue.guildId}] [gen=${gen}] yt-dlp spawn error:`, error.message);
  });
  ffmpeg.on('error', (error) => {
    if (gen !== queue.streamGen || queue.destroying) return;
    console.error(`[music:${queue.guildId}] [gen=${gen}] ffmpeg spawn error:`, error.message);
  });

  ytdlp.stdout.on('error', () => {});
  ffmpeg.stdin.on('error', () => {});
  ytdlp.stdout.pipe(ffmpeg.stdin);

  queue.activeProcs = [ytdlp, ffmpeg];

  const resource = createAudioResource(ffmpeg.stdout, {
    inputType: StreamType.Raw,
    inlineVolume: true,
  });
  if (resource.encoder) {
    try {
      if (typeof resource.encoder.setBitrate === 'function') resource.encoder.setBitrate(128_000);
      if (typeof resource.encoder.setFEC === 'function') resource.encoder.setFEC(true);
      if (typeof resource.encoder.setPLP === 'function') resource.encoder.setPLP(0.05);
      const rawEnc = resource.encoder.encoder;
      const applyCtl = rawEnc?.applyEncoderCTL || rawEnc?.encoderCTL;
      if (typeof applyCtl === 'function') {
        applyCtl.call(rawEnc, 4010, 10);   // OPUS_SET_COMPLEXITY = 10 (max quality)
        applyCtl.call(rawEnc, 4024, 3002); // OPUS_SET_SIGNAL = OPUS_SIGNAL_MUSIC
      }
    } catch {
      // Ignore encoder CTL unsupported errors
    }
  }
  applyLocalVolume(resource, queue.volume);
  queue.activeResource = resource;

  ytdlp.on('close', (code, signal) => {
    if (gen !== queue.streamGen || queue.destroying) return;
    console.log(`[music:${queue.guildId}] [gen=${gen}] ytdlp close code=${code} signal=${signal || 'none'}`);
    if (queue.skipping) return;
    if (code && code !== 0) {
      const lastLine = ytdlpErr.trim().split('\n').slice(-1)[0] || `exit ${code}`;
      console.error(`[music:${queue.guildId}] [gen=${gen}] yt-dlp stream failed (${track.source}): ${lastLine}`);
      const isYoutubeTarget =
        /(?:youtube\.com|youtu\.be)/i.test(String(track.streamUrl || track.webpageUrl || '')) ||
        ['youtube', 'yt music', 'spotify', 'apple music', 'deezer', 'joox'].includes(
          String(track.source || '').toLowerCase()
        );
      if (queue.current === track && (resource.playbackDuration || 0) < 3_000 && isYoutubeTarget) {
        if (Array.isArray(track._altStreamUrls) && track._altStreamUrls.length > 0) {
          const [nextAltUrl, ...remainingAlts] = track._altStreamUrls;
          queue.fallbackTrack = {
            ...track,
            streamUrl: nextAltUrl,
            _altStreamUrls: remainingAlts,
            _triedAlt: true,
          };
        } else if (!track.ytFailedStream) {
          queue.fallbackTrack = { ...track, ytFailedStream: true };
        }
      }
    }
  });

  ffmpeg.on('close', (code) => {
    if (gen !== queue.streamGen || queue.skipping || queue.destroying) return;
    if (code && code !== 0) {
      const lastLine = ffmpegErr.trim().split('\n').slice(-1)[0] || `exit ${code}`;
      console.error(`[music:${queue.guildId}] [gen=${gen}] ffmpeg failed: ${lastLine}`);
    }
  });

  return resource;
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

async function playNext(queue) {
  if (queue.destroying || queue.advancing) return;
  queue.advancing = true;
  const gen = ++queue.streamGen;

  try {
    killActiveProcesses(queue);

    if (queue.current) {
      queue.lastTrack = queue.current;
      recordPlayedUrl(queue, queue.current.webpageUrl);
      if (!queue.fallbackTrack) {
        recordPlayedHistory(queue, queue.current);
      }
    }

    if (queue.fallbackTrack) {
      const failed = queue.fallbackTrack;
      queue.fallbackTrack = null;

      // First retry any alternate verified YouTube match before jumping to SoundCloud
      if (failed._triedAlt && failed.streamUrl) {
        const retryTrack = { ...failed, _triedAlt: false };
        console.warn(`[music:${queue.guildId}] [gen=${gen}] Retrying alternate matched URL for "${retryTrack.title}"...`);
        queue.current = retryTrack;
        queue.lastTickElapsedSec = -1;
        ensureSubscribed(queue);
        const resource = createAudioStream(queue, retryTrack, gen);
        queue.player.play(resource);
        startProgressTicker(queue);
        void syncNowPlayingMessage(queue.guildId);
        return;
      }

      const searchCandidates = [];
      if (failed.originalQuery && !/^https?:\/\//i.test(failed.originalQuery)) {
        searchCandidates.push(failed.originalQuery.trim());
      }
      const cleanedTitle = cleanTrackTitleForSearch(failed.title);
      if (cleanedTitle && !searchCandidates.includes(cleanedTitle)) {
        searchCandidates.push(cleanedTitle);
      }

      for (const candidate of searchCandidates) {
        try {
          console.warn(`[music:${queue.guildId}] [gen=${gen}] Retrying "${candidate}" via SoundCloud fallback...`);
          const scData = await runCommandJson(config.ytdlpPath, [
            '--flat-playlist',
            '--dump-single-json',
            ...buildYtdlpSearchArgs(),
            `scsearch5:${candidate}`,
          ]);
          if (queue.destroying || gen !== queue.streamGen) return;
          const entries = Array.isArray(scData?.entries) ? scData.entries : [];
          const matchedEntry = entries.find((e) => e?.title && isTitleReasonableMatch(failed.title, e.title));
          if (!matchedEntry) {
            console.warn(`[music:${queue.guildId}] [gen=${gen}] No matching SoundCloud track for "${failed.title}".`);
            continue;
          }
          const scUrl = matchedEntry.webpage_url || matchedEntry.url;
          if (!scUrl) continue;
          const scTrack = await fetchTrackInfo(scUrl, candidate, failed.requestedBy, 'soundcloud');
          if (queue.destroying || gen !== queue.streamGen) return;
          scTrack.ytFailedStream = true;
          queue.current = scTrack;
          queue.lastTickElapsedSec = -1;
          ensureSubscribed(queue);
          const resource = createAudioStream(queue, scTrack, gen);
          queue.player.play(resource);
          startProgressTicker(queue);
          void syncNowPlayingMessage(queue.guildId);
          if (queue.textChannel && typeof queue.textChannel.send === 'function') {
            queue.textChannel
              .send(`🔄 YouTube diblokir (403) — dialihkan ke **SoundCloud**: **${scTrack.title}**`)
              .catch(() => {});
          }
          return;
        } catch (scError) {
          console.error(`[music:${queue.guildId}] [gen=${gen}] SoundCloud fallback failed (${candidate}):`, scError.message);
        }
      }

      if (queue.textChannel && typeof queue.textChannel.send === 'function') {
        queue.textChannel
          .send(`⚠️ YouTube memblokir stream **${failed.title}** (HTTP 403) dan lagu yang sama tidak ditemukan di SoundCloud. Coba pasang cookies YouTube (\`YTDLP_COOKIES_PATH\`) atau pakai link SoundCloud/Spotify.`)
          .catch(() => {});
      }
    }

    let nextTrack = null;
    if (queue.loopMode === 'track' && queue.current && !queue.skipping) {
      nextTrack = queue.current;
    } else {
      if (queue.loopMode === 'queue' && queue.current) {
        queue.tracks.push(queue.current);
      }
      nextTrack = queue.tracks.shift() || null;
    }

    queue.skipping = false;

    if (!nextTrack && queue.autoplay && queue.lastTrack && !queue.destroying) {
      const related = await findRelatedTrack(queue.lastTrack, queue.playedUrls).catch(() => null);
      if (queue.destroying || gen !== queue.streamGen) return;
      if (related) {
        nextTrack = related;
      }
    }

    if (!nextTrack) {
      stopProgressTicker(queue);
      queue.current = null;
      queue.activeResource = null;
      queue.lavalinkPaused = false;
      queue.lavalinkStartedAt = 0;
      updateLavalinkPlayerShim(queue);
      if (queue.persistentCardMessage && typeof queue.persistentCardMessage.edit === 'function') {
        queue.persistentCardMessage.edit(buildRequestChannelIdlePayload(queue.history)).catch(() => {});
      } else if (queue.nowPlayingMessage && typeof queue.nowPlayingMessage.edit === 'function') {
        queue.nowPlayingMessage.edit(buildQueueFinishedPayload({ queue, guild: queue.guild })).catch(() => {});
      }

      let flushedTts = false;
      try {
        const tts = require('../features/tts');
        if (tts.hasPendingTts(queue.guildId) && queue.engine === 'local' && queue.connection) {
          clearIdleTimer(queue);
          tts.flushPendingTts(queue.guildId, {
            connection: queue.connection,
            voiceChannelId: queue.voiceChannelId,
            onDone: () => {
              resumeIdleAfterTts(queue.guildId);
            },
          });
          flushedTts = true;
        }
      } catch {
        // Ignore if TTS module not loaded
      }
      if (!flushedTts) {
        scheduleIdleDisconnect(queue, 'Inactive for 5 minutes.');
      }
      return;
    }

    clearIdleTimer(queue, { resetExtension: true });
    queue.current = nextTrack;
    queue.lastTickElapsedSec = -1;
    recordPlayedUrl(queue, nextTrack.webpageUrl);

    if (queue.engine === 'lavalink' && queue.lavalinkPlayer) {
      try {
        const candidates = [];
        if (nextTrack.webpageUrl) candidates.push(nextTrack.webpageUrl);
        const cleaned = cleanTrackTitleForSearch(nextTrack.title);
        if (cleaned) {
          candidates.push(`ytsearch:${cleaned}`);
          candidates.push(`scsearch:${cleaned}`);
        }
        let resolved = null;
        for (const candidate of candidates) {
          resolved = await resolveLavalinkTrack(candidate);
          if (queue.destroying || gen !== queue.streamGen) return;
          if (resolved?.encoded) break;
        }
        if (!resolved?.encoded) {
          throw new Error('Lavalink could not resolve this track.');
        }
        queue.lavalinkPaused = false;
        queue.lavalinkStartedAt = Date.now();
        updateLavalinkPlayerShim(queue);
        await queue.lavalinkPlayer.playTrack({
          track: { encoded: resolved.encoded },
          volume: Math.min(150, Math.max(1, Math.round(queue.volume || 50))),
        });
        console.log(`[music:${queue.guildId}] [lavalink] Playing: ${nextTrack.title}`);
        startProgressTicker(queue);
        void syncNowPlayingMessage(queue.guildId);
        return;
      } catch (llError) {
        console.warn(`[music:${queue.guildId}] Lavalink playback failed (${llError.message}); falling back to local engine.`);
        const vc = queue.guild.channels.cache.get(queue.voiceChannelId);
        if (vc) {
          const switched = await switchQueueToLocal(queue, vc);
          if (queue.destroying || gen !== queue.streamGen) return;
          if (!switched) {
            setImmediate(() => { if (!queue.destroying) void playNext(queue); });
            return;
          }
        } else {
          setImmediate(() => { if (!queue.destroying) void playNext(queue); });
          return;
        }
      }
    }

    try {
      await resolveLazyStream(nextTrack);
      if (queue.destroying || gen !== queue.streamGen) return;
      ensureSubscribed(queue);
      const resource = createAudioStream(queue, nextTrack, gen);
      queue.player.play(resource);
      startProgressTicker(queue);
      void syncNowPlayingMessage(queue.guildId);
    } catch (error) {
      console.error(`[music:${queue.guildId}] [gen=${gen}] Failed to start track:`, error.message);
      setImmediate(() => { if (!queue.destroying) void playNext(queue); });
    }
  } finally {
    queue.advancing = false;
    if (queue.pendingAdvance && !queue.destroying) {
      queue.pendingAdvance = false;
      setImmediate(() => {
        if (!queue.destroying) void playNext(queue);
      });
    }
  }
}

function attachLocalPlayerHandlers(queue) {
  const { guild, connection, player } = queue;
  player.on(AudioPlayerStatus.Playing, () => {
    console.log(`[music:${guild.id}] [local] [gen=${queue.streamGen}] Playing: ${queue.current?.title || 'unknown'}`);
    startProgressTicker(queue);
  });

  player.on('stateChange', (oldState, newState) => {
    console.log(
      `[music:${guild.id}] [gen=${queue.streamGen}] player: ${oldState.status} -> ${newState.status} (title="${queue.current?.title || 'none'}", dur=${queue.activeResource?.playbackDuration || 0}ms)`
    );
    if (queue.destroying || queue.engine !== 'local') return;
    if (oldState.status !== AudioPlayerStatus.Idle && newState.status === AudioPlayerStatus.Idle && !queue.advancing) {
      void playNext(queue);
    }
  });

  player.on('error', (error) => {
    console.error(`[music:${guild.id}] [gen=${queue.streamGen}] Player error:`, error.message);
    if (queue.engine === 'local' && !queue.destroying) {
      if (player.state.status === AudioPlayerStatus.Idle && !queue.advancing) {
        void playNext(queue);
      } else {
        try { player.stop(true); } catch { /* ignore */ }
      }
    }
  });

  if (!connection._nazkeehMusicBound) {
    connection._nazkeehMusicBound = true;
    connection.on('error', (error) => {
      console.error(`[music:${guild.id}] Voice connection error:`, error.message);
    });

    connection.on('stateChange', (oldState, newState) => {
      if (newState.status === VoiceConnectionStatus.Ready && oldState.status !== newState.status) {
        console.log(`[music:${guild.id}] Voice connected (Ready)`);
      }
    });

    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5000),
        ]);
      } catch {
        destroyQueue(guild.id);
      }
    });
  }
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

async function recoverLavalinkTrack(queue, errorMsg) {
  if (!queue || queue.destroying || queue.engine !== 'lavalink' || !queue.current || queue.lavalinkRecovering) {
    return;
  }
  queue.lavalinkRecovering = true;
  const track = queue.current;
  track._llRetry = (track._llRetry || 0) + 1;

  try {
    // Tier 1: Extract direct HTTP audio URL via yt-dlp and stream inside Lavalink
    if (track._llRetry === 1) {
      const targetUrl = track.streamUrl || track.webpageUrl;
      const directUrl = await extractDirectStreamUrl(targetUrl);
      if (directUrl) {
        const resolved = await resolveLavalinkTrack(directUrl);
        if (resolved?.encoded && !queue.destroying && queue.lavalinkPlayer) {
          queue.lavalinkPaused = false;
          queue.lavalinkStartedAt = Date.now();
          updateLavalinkPlayerShim(queue);
          await queue.lavalinkPlayer.playTrack({
            track: { encoded: resolved.encoded },
            volume: Math.min(150, Math.max(1, Math.round(queue.volume || 100))),
          });
          console.log(`[music:${queue.guildId}] [lavalink] Recovered via yt-dlp HTTP stream: ${track.title}`);
          startProgressTicker(queue);
          void syncNowPlayingMessage(queue.guildId);
          return;
        }
      }
      track._llRetry = 2;
    }

    // Tier 2: SoundCloud lookup played directly inside Lavalink
    if (track._llRetry === 2) {
      const cleaned = cleanTrackTitleForSearch(track.title);
      if (cleaned) {
        const scResolved = await resolveLavalinkTrack(`scsearch:${cleaned}`);
        if (scResolved?.encoded && !queue.destroying && queue.lavalinkPlayer) {
          queue.lavalinkPaused = false;
          queue.lavalinkStartedAt = Date.now();
          updateLavalinkPlayerShim(queue);
          await queue.lavalinkPlayer.playTrack({
            track: { encoded: scResolved.encoded },
            volume: Math.min(150, Math.max(1, Math.round(queue.volume || 100))),
          });
          console.log(`[music:${queue.guildId}] [lavalink] Recovered via SoundCloud: ${track.title}`);
          startProgressTicker(queue);
          void syncNowPlayingMessage(queue.guildId);
          return;
        }
      }
    }
  } catch (err) {
    console.warn(`[music:${queue.guildId}] [lavalink] Recovery retry failed:`, err?.message || err);
  } finally {
    queue.lavalinkRecovering = false;
  }

  // Tier 3: Ultimate Backup — switch seamlessly to Local Opsi 2 (@discordjs/opus Raw PCM)
  console.warn(`[music:${queue.guildId}] [lavalink] Switching to Local backup engine (${errorMsg}): ${track.title}`);
  const vc = queue.guild.channels.cache.get(queue.voiceChannelId);
  if (vc && (await switchQueueToLocal(queue, vc))) {
    try {
      await resolveLazyStream(track);
      const resource = createAudioStream(queue, track);
      queue.player.play(resource);
      startProgressTicker(queue);
      void syncNowPlayingMessage(queue.guildId);
      return;
    } catch (localErr) {
      console.error(`[music:${queue.guildId}] [local] Fallback playback failed:`, localErr.message);
    }
  }
  playNext(queue);
}

function attachLavalinkPlayerHandlers(queue, llPlayer) {
  llPlayer.on('end', (data) => {
    if (queue.destroying || queue.engine !== 'lavalink' || queue.lavalinkRecovering) return;
    if (data?.reason === 'replaced' || data?.reason === 'loadFailed') return;
    playNext(queue);
  });

  llPlayer.on('exception', (err) => {
    const msg = err?.exception?.message || 'Track exception';
    console.error(`[music:${queue.guildId}] [lavalink] Track exception:`, msg);
    if (!queue.destroying && queue.engine === 'lavalink') {
      void recoverLavalinkTrack(queue, msg);
    }
  });

  llPlayer.on('stuck', () => {
    console.warn(`[music:${queue.guildId}] [lavalink] Track stuck; skipping to next.`);
    if (!queue.destroying && queue.engine === 'lavalink') playNext(queue);
  });

  llPlayer.on('closed', (data) => {
    if (!queue.destroying && queue.engine === 'lavalink' && queues.has(queue.guildId)) {
      console.warn(`[music:${queue.guildId}] [lavalink] Voice closed (${data?.code || 'unknown'}).`);
      destroyQueue(queue.guildId, 'Voice connection closed.');
    }
  });
}

async function switchQueueToLocal(queue, voiceChannel) {
  if (!queue || queue.destroying) return false;
  if (queue.engine === 'local' && queue.connection && queue.player) return true;

  if (queue.lavalinkPlayer) {
    queue.lavalinkPlayer = null;
    await leaveLavalinkVoice(queue.guildId);
  }

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: queue.guild.id,
    adapterCreator: queue.guild.voiceAdapterCreator,
    selfDeaf: true,
  });
  const player = createAudioPlayer({
    behaviors: { noSubscriber: NoSubscriberBehavior.Stop },
  });
  queue.subscription = connection.subscribe(player);

  queue.engine = 'local';
  queue.connection = connection;
  queue.player = player;
  queue.lavalinkPaused = false;
  queue.lavalinkStartedAt = 0;
  attachLocalPlayerHandlers(queue);

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
    return true;
  } catch {
    destroyQueue(queue.guildId);
    return false;
  }
}

function getOrCreateQueue(guild, voiceChannel, textChannel) {
  const existing = queues.get(guild.id);
  if (existing) {
    if (existing.engine === 'lavalink' && !existing.destroying) {
      existing.textChannel = textChannel;
      return existing;
    }
    if (existing.connection && existing.connection.state.status !== VoiceConnectionStatus.Destroyed && !existing.destroying) {
      existing.textChannel = textChannel;
      return existing;
    }
    destroyQueue(guild.id, 'Replacing stale queue.');
  }

  if (isLavalinkReady()) {
    const queue = {
      guildId: guild.id,
      guild,
      engine: 'lavalink',
      voiceChannelId: voiceChannel.id,
      textChannel,
      nowPlayingMessage: null,
      persistentCardMessage: null,
      idlePromptMessage: null,
      idleStage: 'none',
      idleExtended: false,
      idleReason: null,
      connection: null,
      player: { state: { status: AudioPlayerStatus.Idle } },
      lavalinkPlayer: null,
      lavalinkPaused: false,
      lavalinkStartedAt: 0,
      lavalinkRecovering: false,
      tracks: [],
      history: [],
      current: null,
      lastTrack: null,
      playedUrls: new Set(),
      autoplay: false,
      loopMode: 'off', // 'off' | 'track' | 'queue'
      volume: 50, // 1-150 percent
      activeProcs: [],
      activeResource: null,
      subscription: null,
      streamGen: 0,
      advancing: false,
      pendingAdvance: false,
      idleTimer: null,
      progressTimer: null,
      lastTickElapsedSec: -1,
      skipping: false,
      destroying: false,
    };
    queues.set(guild.id, queue);
    return queue;
  }

  const existingConn = getVoiceConnection(guild.id);
  const canReuse =
    existingConn &&
    existingConn.state.status !== VoiceConnectionStatus.Destroyed &&
    existingConn.joinConfig?.channelId === voiceChannel.id;

  const connection = canReuse
    ? existingConn
    : joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: guild.id,
        adapterCreator: guild.voiceAdapterCreator,
        selfDeaf: true,
      });

  const player = createAudioPlayer({
    behaviors: { noSubscriber: NoSubscriberBehavior.Stop },
  });
  const subscription = connection.subscribe(player);

  const queue = {
    guildId: guild.id,
    guild,
    engine: 'local',
    voiceChannelId: voiceChannel.id,
    textChannel,
    nowPlayingMessage: null,
    persistentCardMessage: null,
    idlePromptMessage: null,
    idleStage: 'none',
    idleExtended: false,
    idleReason: null,
    connection,
    player,
    lavalinkPlayer: null,
    lavalinkPaused: false,
    lavalinkStartedAt: 0,
    tracks: [],
    history: [],
    current: null,
    lastTrack: null,
    playedUrls: new Set(),
    autoplay: false,
    loopMode: 'off', // 'off' | 'track' | 'queue'
    volume: 50, // 1-150 percent
    activeProcs: [],
    activeResource: null,
    subscription,
    streamGen: 0,
    advancing: false,
    pendingAdvance: false,
    idleTimer: null,
    progressTimer: null,
    lastTickElapsedSec: -1,
    skipping: false,
    destroying: false,
  };

  attachLocalPlayerHandlers(queue);
  queues.set(guild.id, queue);
  return queue;
}

async function enqueueResolvedTrack(guild, voiceChannel, textChannel, track) {
  try {
    // Pause any active TTS speech without disconnecting or losing bound channel / deferred queue
    const { pauseTtsForMusic } = require('../features/tts');
    pauseTtsForMusic(guild.id);
  } catch {
    // Ignore if TTS module not loaded
  }

  const isNew = !queues.has(guild.id);
  const queue = getOrCreateQueue(guild, voiceChannel, textChannel);

  if (isNew || !queue.persistentCardMessage) {
    const settings = await getCachedGuildSettings(guild.id).catch(() => null);
    if (isNew) {
      const defaultVol = Number(settings?.default_music_volume);
      if (Number.isFinite(defaultVol) && defaultVol >= 1 && defaultVol <= 150) {
        queue.volume = Math.round(defaultVol);
      }
    }
    if (settings?.music_channel_id && !queue.persistentCardMessage) {
      const cardMsg = await resolvePersistentCard(guild, settings);
      if (cardMsg) {
        queue.persistentCardMessage = cardMsg;
        queue.nowPlayingMessage = cardMsg;
      }
    }
  }

  if (queue.engine === 'lavalink') {
    if (!queue.lavalinkPlayer) {
      try {
        const llPlayer = await joinLavalinkVoice({
          guildId: guild.id,
          channelId: voiceChannel.id,
          shardId: guild.shardId || 0,
        });
        queue.lavalinkPlayer = llPlayer;
        attachLavalinkPlayerHandlers(queue, llPlayer);
      } catch (err) {
        console.warn(`[music:${guild.id}] Lavalink join failed (${err.message}); falling back to local engine.`);
        const ok = await switchQueueToLocal(queue, voiceChannel);
        if (!ok) {
          throw new Error('Voice connection timed out (check bot permissions or UDP connectivity).');
        }
      }
    }
  } else if (queue.connection.state.status !== VoiceConnectionStatus.Ready) {
    try {
      await entersState(queue.connection, VoiceConnectionStatus.Ready, 15_000);
    } catch {
      destroyQueue(guild.id);
      throw new Error('Voice connection timed out (check bot permissions or UDP connectivity).');
    }
  }

  const isIdle = !queue.current && !isQueuePaused(queue);
  queue.tracks.push(track);
  console.log(`[music:${guild.id}] enqueue source=${track.source} title="${track.title}" idle=${isIdle} qLen=${queue.tracks.length}`);

  if (isIdle) {
    if (queue.engine === 'local') {
      ensureSubscribed(queue);
    }
    await playNext(queue);
    return { track: queue.current || track, startedImmediately: true, position: 0 };
  }

  return { track, startedImmediately: false, position: queue.tracks.length };
}

async function enqueue(guild, voiceChannel, textChannel, rawQuery, requestedBy) {
  if (isDirectUrl(rawQuery)) {
    const resolved = await resolvePlatformUrl(rawQuery, requestedBy);
    if (!resolved.native) {
      const [first, ...rest] = resolved.tracks;
      const firstResult = await enqueueResolvedTrack(guild, voiceChannel, textChannel, first);
      if (rest.length > 0) {
        const queue = getQueue(guild.id);
        if (queue) {
          queue.tracks.push(...rest);
        }
      }
      return {
        ...firstResult,
        addedCount: resolved.tracks.length,
        playlistName: resolved.playlistName || null,
      };
    }
    if (isExplicitPlaylistUrl(resolved.url)) {
      const { playlistName, tracks } = await fetchPlaylistTracks(
        resolved.url,
        rawQuery,
        requestedBy,
        resolved.source,
        MAX_PLAYLIST_TRACKS
      );
      const [first, ...rest] = tracks;
      const firstResult = await enqueueResolvedTrack(guild, voiceChannel, textChannel, first);
      if (rest.length > 0) {
        const queue = getQueue(guild.id);
        if (queue) {
          queue.tracks.push(...rest);
        }
      }
      return {
        ...firstResult,
        addedCount: tracks.length,
        playlistName,
      };
    }
    const track = await fetchTrackInfo(resolved.url, rawQuery, requestedBy, resolved.source);
    return { ...(await enqueueResolvedTrack(guild, voiceChannel, textChannel, track)), addedCount: 1, playlistName: null };
  }

  const track = await resolveTrack(rawQuery, requestedBy);
  return { ...(await enqueueResolvedTrack(guild, voiceChannel, textChannel, track)), addedCount: 1, playlistName: null };
}

function skip(guildId) {
  const queue = queues.get(guildId);
  if (!queue || !queue.current) return null;

  const skipped = queue.current;
  queue.skipping = true;
  queue.fallbackTrack = null;
  queue.streamGen += 1;
  if (queue.engine === 'lavalink' && queue.lavalinkPlayer) {
    queue.lavalinkPlayer.stopTrack().catch(() => {});
    return skipped;
  }
  killActiveProcesses(queue);
  if (queue.advancing) {
    queue.pendingAdvance = true;
    try { queue.player.stop(true); } catch { /* ignore */ }
    return skipped;
  }
  queue.player.stop(true);
  if (queue.player.state.status === AudioPlayerStatus.Idle && !queue.advancing) {
    void playNext(queue);
  }
  return skipped;
}

async function joinVoice(guild, voiceChannel, textChannel) {
  if (!guild || !voiceChannel) {
    return { ok: false, error: 'Join a voice channel first.' };
  }

  const existing = queues.get(guild.id);
  if (existing && !existing.destroying) {
    const alive =
      existing.engine === 'lavalink' ||
      (existing.connection && existing.connection.state.status !== VoiceConnectionStatus.Destroyed);
    if (alive && existing.voiceChannelId === voiceChannel.id) {
      existing.textChannel = textChannel;
      return { ok: true, alreadyConnected: true, voiceChannel };
    }
    if (existing.current) {
      return {
        ok: false,
        error: `Already playing music in <#${existing.voiceChannelId}>. Stop playback or join that channel first.`,
      };
    }
    destroyQueue(guild.id, 'Moving voice channel.');
  }

  try {
    const { getTtsSession, pauseTtsForMusic, stopTtsSession } = require('../features/tts');
    const ttsSession = getTtsSession(guild.id);
    if (ttsSession?.voiceChannelId && ttsSession.voiceChannelId !== voiceChannel.id) {
      stopTtsSession(guild.id);
    } else {
      pauseTtsForMusic(guild.id);
    }
  } catch {
    // Ignore if TTS module not loaded
  }

  const isNew = !queues.has(guild.id);
  const queue = getOrCreateQueue(guild, voiceChannel, textChannel);

  if (isNew || !queue.persistentCardMessage) {
    const settings = await getCachedGuildSettings(guild.id).catch(() => null);
    if (isNew) {
      const defaultVol = Number(settings?.default_music_volume);
      if (Number.isFinite(defaultVol) && defaultVol >= 1 && defaultVol <= 150) {
        queue.volume = Math.round(defaultVol);
      }
    }
    if (settings?.music_channel_id && !queue.persistentCardMessage) {
      const cardMsg = await resolvePersistentCard(guild, settings);
      if (cardMsg) {
        queue.persistentCardMessage = cardMsg;
        queue.nowPlayingMessage = cardMsg;
      }
    }
  }

  if (queue.engine === 'lavalink') {
    if (!queue.lavalinkPlayer) {
      try {
        const llPlayer = await joinLavalinkVoice({
          guildId: guild.id,
          channelId: voiceChannel.id,
          shardId: guild.shardId || 0,
        });
        queue.lavalinkPlayer = llPlayer;
        attachLavalinkPlayerHandlers(queue, llPlayer);
      } catch (err) {
        console.warn(`[music:${guild.id}] Lavalink join failed (${err.message}); falling back to local engine.`);
        const ok = await switchQueueToLocal(queue, voiceChannel);
        if (!ok) {
          return { ok: false, error: 'Voice connection timed out (check bot permissions or UDP connectivity).' };
        }
      }
    }
  } else if (queue.connection.state.status !== VoiceConnectionStatus.Ready) {
    try {
      await entersState(queue.connection, VoiceConnectionStatus.Ready, 15_000);
    } catch {
      destroyQueue(guild.id);
      return { ok: false, error: 'Voice connection timed out (check bot permissions or UDP connectivity).' };
    }
  }

  if (!queue.current) {
    scheduleIdleDisconnect(queue, 'Inactive for 5 minutes.');
  }

  return { ok: true, alreadyConnected: false, voiceChannel };
}

function leaveVoice(guildId) {
  const stoppedMusic = destroyQueue(guildId, 'Disconnected from voice.');
  let stoppedTts = false;
  try {
    const { stopTtsSession } = require('../features/tts');
    stoppedTts = Boolean(stopTtsSession(guildId));
  } catch {
    // Ignore if TTS module not loaded
  }
  return Boolean(stoppedMusic || stoppedTts);
}

function stop(guildId, options = {}) {
  return destroyQueue(guildId, 'Stopped and disconnected.', options);
}

function togglePause(guildId) {
  const queue = queues.get(guildId);
  if (!queue || !queue.current) return null;

  if (queue.engine === 'lavalink' && queue.lavalinkPlayer) {
    if (queue.lavalinkPaused) {
      queue.lavalinkPaused = false;
      updateLavalinkPlayerShim(queue);
      queue.lavalinkPlayer.setPaused(false).catch(() => {});
      clearIdleTimer(queue, { resetExtension: true });
      startProgressTicker(queue);
      void syncNowPlayingMessage(guildId);
      return 'resumed';
    }
    queue.lavalinkPaused = true;
    updateLavalinkPlayerShim(queue);
    queue.lavalinkPlayer.setPaused(true).catch(() => {});
    stopProgressTicker(queue);
    scheduleIdleDisconnect(queue, 'Paused for too long.');
    void syncNowPlayingMessage(guildId);
    return 'paused';
  }

  if (queue.player.state.status === AudioPlayerStatus.Paused) {
    queue.player.unpause();
    clearIdleTimer(queue, { resetExtension: true });
    startProgressTicker(queue);
    void syncNowPlayingMessage(guildId);
    return 'resumed';
  }

  queue.player.pause();
  stopProgressTicker(queue);
  scheduleIdleDisconnect(queue, 'Paused for too long.');
  void syncNowPlayingMessage(guildId);
  return 'paused';
}

function setLoop(guildId, mode) {
  const queue = queues.get(guildId);
  if (!queue) return null;
  queue.loopMode = mode;
  void syncNowPlayingMessage(guildId);
  return queue.loopMode;
}

function setVolume(guildId, percent) {
  const queue = queues.get(guildId);
  if (!queue) return null;
  const clamped = Math.min(150, Math.max(1, Math.round(Number(percent) || 100)));
  queue.volume = clamped;
  if (queue.engine === 'lavalink' && queue.lavalinkPlayer) {
    queue.lavalinkPlayer.setGlobalVolume(clamped).catch(() => {});
  } else if (queue.activeResource?.volume) {
    applyLocalVolume(queue.activeResource, clamped);
  }
  void syncNowPlayingMessage(guildId);
  return clamped;
}

function shuffle(guildId) {
  const queue = queues.get(guildId);
  if (!queue) return null;
  if (queue.tracks.length < 2) return 0;

  for (let i = queue.tracks.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [queue.tracks[i], queue.tracks[j]] = [queue.tracks[j], queue.tracks[i]];
  }
  void syncNowPlayingMessage(guildId);
  return queue.tracks.length;
}

function removeTrack(guildId, oneBasedPosition) {
  const queue = queues.get(guildId);
  if (!queue || queue.tracks.length === 0) return null;

  const index = Math.floor(Number(oneBasedPosition)) - 1;
  if (!Number.isInteger(index) || index < 0 || index >= queue.tracks.length) {
    return null;
  }

  const [removed] = queue.tracks.splice(index, 1);
  void syncNowPlayingMessage(guildId);
  return removed;
}

function moveTrackToTop(guildId, oneBasedPosition) {
  const queue = queues.get(guildId);
  if (!queue || queue.tracks.length < 2) return null;

  const index = Math.floor(Number(oneBasedPosition)) - 1;
  if (!Number.isInteger(index) || index < 1 || index >= queue.tracks.length) {
    return null;
  }

  const [moved] = queue.tracks.splice(index, 1);
  queue.tracks.unshift(moved);
  void syncNowPlayingMessage(guildId);
  return moved;
}

function toggleAutoplay(guildId, explicitState = null) {
  const queue = queues.get(guildId);
  if (!queue) return null;
  queue.autoplay = typeof explicitState === 'boolean' ? explicitState : !queue.autoplay;
  void syncNowPlayingMessage(guildId);
  return queue.autoplay;
}

function getQueue(guildId) {
  return queues.get(guildId) || null;
}

function handleVoiceStateUpdate(oldState, newState) {
  const guildId = oldState.guild?.id || newState.guild?.id;
  if (!guildId) return;

  const queue = queues.get(guildId);
  if (!queue) return;

  const botId = oldState.client?.user?.id || newState.client?.user?.id;
  if (botId && oldState.id === botId) {
    if (oldState.channelId && !newState.channelId) {
      const wasPlaying = Boolean(queue.current || queue.tracks.length > 0);
      const notifyChannel = queue.textChannel;
      const trackTitle = queue.current?.title || '';
      const wasIntentional = queue.destroying;
      destroyQueue(guildId);

      if (!wasIntentional && wasPlaying && notifyChannel && typeof notifyChannel.send === 'function') {
        notifyChannel
          .send(generateVoiceKickMessage(trackTitle))
          .catch(() => {});
      }
      return;
    }

    if (newState.channelId && newState.channelId !== oldState.channelId) {
      queue.voiceChannelId = newState.channelId;
      if (queue.current && queue.textChannel && typeof queue.textChannel.send === 'function') {
        const targetName = newState.channel?.name || 'VC lain';
        queue.textChannel
          .send(generateVoiceMoveMessage(targetName, queue.current.title))
          .catch(() => {});
      }
    }

    if (newState.channelId && !oldState.serverMute && newState.serverMute && queue.current && queue.textChannel) {
      queue.textChannel
        .send(generateVoiceMuteMessage(queue.current.title))
        .catch(() => {});
    } else if (newState.channelId && oldState.serverMute && !newState.serverMute && queue.current && queue.textChannel) {
      queue.textChannel
        .send(generateVoiceUnmuteMessage())
        .catch(() => {});
    }
    return;
  }

  const channel = oldState.guild.channels.cache.get(queue.voiceChannelId);
  if (!channel || !channel.isVoiceBased()) return;

  const humanCount = channel.members.filter((member) => !member.user.bot).size;
  if (humanCount === 0) {
    scheduleIdleDisconnect(queue, 'Voice channel empty.');
  } else if (queue.current) {
    clearIdleTimer(queue, { resetExtension: true });
  }
}

function destroyAll() {
  for (const guildId of [...queues.keys()]) {
    destroyQueue(guildId, 'Bot shutting down.');
  }
}

module.exports = {
  PROGRESS_TICK_MS,
  bindPersistentCard,
  buildYtdlpSearchArgs,
  cleanTrackTitleForSearch,
  extractDirectStreamUrl,
  findRelatedTrack,
  getElapsedSec,
  isDirectUrl,
  isExplicitPlaylistUrl,
  isTitleReasonableMatch,
  moveTrackToTop,
  normalizeSearchEntry,
  resolveLazyStream,
  resolvePersistentCard,
  scoreTrackCandidate,
  searchTracks,
  toggleAutoplay,
  unbindPersistentCard,
  enqueueResolvedTrack,
  enqueue,
  joinVoice,
  leaveVoice,
  skip,
  stop,
  togglePause,
  setLoop,
  setVolume,
  shuffle,
  removeTrack,
  getQueue,
  extendIdleSession,
  setNowPlayingMessage,
  syncNowPlayingMessage,
  handleVoiceStateUpdate,
  pauseIdleForTts,
  resumeIdleAfterTts,
  destroyAll,
};
