'use strict';

const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
} = require('discord.js');
const { formatDuration, formatElapsed } = require('../utils/format');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const SEARCH_TTL_MS = 120_000;
const SEARCH_PAGE_SIZE = 10;
const MAX_SESSIONS = 200;
const searchSessions = new Map();

const SEARCH_PLATFORMS = [
  { value: 'youtube', label: 'YouTube' },
  { value: 'soundcloud', label: 'SoundCloud (No YT 403)' },
  { value: 'ytmusic', label: 'YT Music' },
  { value: 'deezer', label: 'Deezer' },
  { value: 'apple', label: 'Apple Music' },
];

function getPlatformDisplay(platform) {
  const found = SEARCH_PLATFORMS.find((p) => p.value === platform);
  return found ? found.label.replace(/\s*\(.*?\)\s*$/, '') : 'YouTube';
}

function pruneSearchSessions(now = Date.now()) {
  for (const [id, session] of searchSessions.entries()) {
    if (session.expiresAt <= now) searchSessions.delete(id);
  }
  while (searchSessions.size >= MAX_SESSIONS) {
    const oldestKey = searchSessions.keys().next().value;
    if (!oldestKey) break;
    searchSessions.delete(oldestKey);
  }
}

function createSearchSession({ ownerId, guildId, query, tracks, ephemeralPicker = false, platform = 'youtube' }) {
  const now = Date.now();
  pruneSearchSessions(now);
  const id = crypto.randomBytes(5).toString('hex');
  searchSessions.set(id, {
    id,
    ownerId,
    guildId,
    query: String(query || '').trim(),
    tracks: Array.isArray(tracks) ? tracks : [],
    page: 0,
    platform: String(platform || 'youtube'),
    ephemeralPicker: Boolean(ephemeralPicker),
    expiresAt: now + SEARCH_TTL_MS,
  });
  return id;
}

function getSearchSession(id) {
  const session = searchSessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    searchSessions.delete(id);
    return null;
  }
  return session;
}

function updateSearchSession(id, patch = {}) {
  const session = getSearchSession(id);
  if (!session) return null;
  if (typeof patch.query === 'string') session.query = patch.query.trim();
  if (Array.isArray(patch.tracks)) session.tracks = patch.tracks;
  if (Number.isFinite(patch.page)) session.page = Math.max(0, Math.floor(patch.page));
  if (typeof patch.platform === 'string') session.platform = patch.platform;
  session.expiresAt = Date.now() + SEARCH_TTL_MS;
  return session;
}

function deleteSearchSession(id) {
  return searchSessions.delete(id);
}

function truncateText(value, max) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function escapeLinkLabel(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .trim();
}

function formatSourceLabel(source) {
  return source ? source.charAt(0).toUpperCase() + source.slice(1) : 'Audio';
}

function buildMusicTrackContainer({ result, queue, voiceChannelName, requesterName, paused = false }) {
  const title = result.startedImmediately
    ? paused
      ? 'Paused'
      : 'Now Playing'
    : `Queued #${result.position}`;
  const queuedCount = queue?.tracks?.length ?? 0;
  const footerParts = [voiceChannelName];
  if (result.startedImmediately && queuedCount > 0) footerParts.push(`${queuedCount} queued`);
  footerParts.push(`Requested by ${requesterName}`);

  return buildContainer({
    color: paused ? COLORS.WARNING : result.startedImmediately ? COLORS.MUSIC : COLORS.BRAND,
    header: `## ${title}\n[${escapeLinkLabel(result.track.title)}](${result.track.webpageUrl})`,
    thumbnailUrl: result.track.thumbnail,
    sections: [
      `\`${formatDuration(result.track.durationSec)}\` · ${formatSourceLabel(result.track.source)} · Vol \`${queue?.volume ?? 100}%\` · Loop \`${(queue?.loopMode || 'off').toUpperCase()}\``,
    ],
    footer: footerParts.filter(Boolean).join(' · '),
  });
}

function buildPlaybackBar(elapsedSec, durationSec, width = 10) {
  const elapsed = Math.max(0, Math.floor(Number(elapsedSec) || 0));
  const duration = Math.max(0, Math.floor(Number(durationSec) || 0));
  if (duration <= 0) {
    return `\`${formatElapsed(elapsed)} / LIVE\``;
  }
  const clamped = Math.min(duration, elapsed);
  const ratio = Math.min(1, Math.max(0, clamped / duration));
  const marker = Math.min(width - 1, Math.floor(ratio * width));
  const bar = `${'━'.repeat(marker)}●${'─'.repeat(Math.max(0, width - marker - 1))}`;
  return `\`${formatElapsed(clamped)} / ${formatDuration(duration)}\` ${bar}`;
}

function buildQueueManageSelect(tracks) {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;
  const options = [];

  for (let i = 1; i < Math.min(tracks.length, 10); i += 1) {
    const pos = i + 1;
    options.push({
      label: truncateText(`↑ Top #${pos} · ${tracks[i].title}`, 95),
      value: `top:${pos}`,
    });
  }
  for (let i = 0; i < Math.min(tracks.length, 10); i += 1) {
    const pos = i + 1;
    options.push({
      label: truncateText(`× Remove #${pos} · ${tracks[i].title}`, 95),
      value: `rm:${pos}`,
    });
  }
  if (options.length === 0) return null;

  const select = new StringSelectMenuBuilder()
    .setCustomId('music_queue_manage')
    .setPlaceholder('Manage queue (move to top / remove)')
    .addOptions(options.slice(0, 25));

  return new ActionRowBuilder().addComponents(select);
}

function formatRecentHistorySection(history, maxItems = 3, heading = 'Recently Played') {
  if (!Array.isArray(history) || history.length === 0) return null;
  const shown = history.slice(0, maxItems);
  const lines = shown.map(
    (t, i) => `\`${String(i + 1).padStart(2, '0')}\` [${escapeLinkLabel(truncateText(t.title, 54))}](${t.webpageUrl}) · \`${formatDuration(t.durationSec)}\``
  );
  const extra = history.length > maxItems ? `\n+${history.length - maxItems} more` : '';
  return `**${heading} (${history.length})**\n${lines.join('\n')}${extra}`;
}

function buildRequestChannelIdlePayload(history = []) {
  const sections = [
    'Nothing playing right now.\nType any **song title** or **URL** in this channel to play immediately — your message will be cleaned up automatically.',
  ];
  const recentSection = formatRecentHistorySection(history, 3, 'Recently Played');
  if (recentSection) sections.push(recentSection);

  const container = buildContainer({
    color: COLORS.MUSIC,
    header: '## Music Request Channel',
    sections,
    footer: 'Join a voice channel first · Or tap + Add Song below',
  });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('music_add_song')
      .setLabel('+ Add Song')
      .setStyle(ButtonStyle.Success)
  );
  return v2Payload({ container, actionRows: [row] });
}

function buildLiveNowPlayingPayload({
  queue,
  guild,
  track = null,
  paused = false,
  addedTrack = null,
  addedPosition = 0,
  addedCount = 1,
  playlistName = null,
}) {
  const active = track || queue?.current;
  if (!active) return buildPlaybackEndedPayload('Nothing playing.');

  const vcName =
    guild?.channels?.cache?.get(queue.voiceChannelId)?.name ||
    'Voice Channel';
  const elapsedSec =
    queue?.engine === 'lavalink'
      ? Math.floor(
          (Number(queue?.lavalinkPlayer?.position) ||
            (queue?.lavalinkStartedAt && !paused ? Date.now() - queue.lavalinkStartedAt : 0)) / 1000
        )
      : Math.floor((queue?.activeResource?.playbackDuration || 0) / 1000);
  const remainingSec = !paused && active.durationSec > 0
    ? Math.max(0, Math.floor(active.durationSec) - elapsedSec)
    : 0;
  const endsNote = !paused && remainingSec > 3
    ? ` · Ends <t:${Math.floor(Date.now() / 1000) + remainingSec}:R>`
    : '';
  const sourceLabel =
    queue?.engine === 'lavalink'
      ? `${formatSourceLabel(active.source)} (Lavalink)`
      : formatSourceLabel(active.source);
  const progressLine = `${buildPlaybackBar(elapsedSec, active.durationSec)}${endsNote}`;
  const statusLine = `${progressLine}\n${sourceLabel} · Vol \`${queue?.volume ?? 100}%\` · Loop \`${(queue?.loopMode || 'off').toUpperCase()}\` · Autoplay \`${queue?.autoplay ? 'ON' : 'OFF'}\``;
  const addedNote = addedCount > 1
    ? `\nQueued \`${addedCount}\` track(s) from **${truncateText(playlistName || 'Playlist', 60)}**`
    : addedTrack
      ? `\nQueued \`#${addedPosition}\` — **${truncateText(addedTrack.title, 60)}**`
      : '';

  const upcomingTracks = Array.isArray(queue?.tracks) ? queue.tracks : [];
  let queueSection = '**Up Next**\nNo upcoming tracks. Add more with `/music play` or `n!play`.';
  if (upcomingTracks.length > 0) {
    const totalSec = upcomingTracks.reduce((sum, t) => sum + (Number(t.durationSec) || 0), 0);
    const lines = upcomingTracks
      .slice(0, 10)
      .map((t, i) => `\`${String(i + 1).padStart(2, '0')}\` [${escapeLinkLabel(truncateText(t.title, 54))}](${t.webpageUrl}) · \`${formatDuration(t.durationSec)}\``);
    const extra = upcomingTracks.length > 10 ? `\n+${upcomingTracks.length - 10} more` : '';
    queueSection = `**Up Next (${upcomingTracks.length} · ${formatDuration(totalSec)})**\n${lines.join('\n')}${extra}`;
  }

  const recentSection = formatRecentHistorySection(queue?.history, 3, 'Recently Played');
  const sections = [`${statusLine}${addedNote}`, queueSection];
  if (recentSection) sections.push(recentSection);

  const container = buildContainer({
    color: paused ? COLORS.WARNING : COLORS.MUSIC,
    header: `## ${paused ? 'Paused' : 'Now Playing'}\n[${escapeLinkLabel(active.title)}](${active.webpageUrl})`,
    thumbnailUrl: active.thumbnail,
    sections,
    footer: `${vcName} · Requested by ${active.requestedBy || 'Member'}`,
  });

  const actionRows = [
    buildMusicControlRow(paused, upcomingTracks.length),
    buildMusicQuickSelect(Boolean(queue?.autoplay)),
  ];
  const manageRow = buildQueueManageSelect(upcomingTracks);
  if (manageRow) actionRows.push(manageRow);

  return v2Payload({ container, actionRows });
}

function buildQueueFinishedPayload({ queue, guild }) {
  const vcName =
    guild?.channels?.cache?.get(queue?.voiceChannelId)?.name ||
    'Voice Channel';
  const sections = [
    'All tracks in the queue have finished playing.\nTap **+ Add Song** below or run `/music play` to queue more tracks.',
  ];
  const playedSection = formatRecentHistorySection(queue?.history, 8, 'Played This Session');
  if (playedSection) sections.push(playedSection);

  const container = buildContainer({
    color: COLORS.NEUTRAL,
    header: '## Queue Finished',
    sections,
    footer: `${vcName} · Auto-disconnects in 5m if idle`,
  });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('music_add_song')
      .setLabel('+ Add Song')
      .setStyle(ButtonStyle.Success)
  );
  if (Array.isArray(queue?.history) && queue.history.length > 0) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('music_replay_last')
        .setLabel('Replay Last')
        .setStyle(ButtonStyle.Primary)
    );
  }
  return v2Payload({ container, actionRows: [row] });
}

function buildPlaybackEndedPayload(reason = 'Playback ended.') {
  const container = buildContainer({
    color: COLORS.NEUTRAL,
    header: '## Playback Ended',
    sections: [reason],
  });
  return v2Payload({ container, actionRows: [] });
}

function buildIdleConfirmPayload(guildId, leaveTs) {
  const container = buildContainer({
    color: COLORS.WARNING,
    header: '## Still Listening?',
    sections: [
      `Idle for 3 minutes. Stay for 10 more minutes, or I will disconnect <t:${leaveTs}:R>.`,
    ],
  });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`music_idle_stay:${guildId}`)
      .setLabel('Stay (+10m)')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`music_idle_leave:${guildId}`)
      .setLabel('Leave Now')
      .setStyle(ButtonStyle.Danger)
  );
  return v2Payload({ container, actionRows: [row] });
}

function buildIdleExtendedPayload(leaveTs) {
  const container = buildContainer({
    color: COLORS.SUCCESS,
    header: '## Staying (+10m)',
    sections: [
      `Staying in voice for 10 more minutes (disconnecting <t:${leaveTs}:R> if still idle). No further extensions.`,
    ],
  });
  return v2Payload({ container, actionRows: [] });
}

function paginateTracks(tracks, requestedPage = 0) {
  const list = Array.isArray(tracks) ? tracks : [];
  const totalPages = Math.max(1, Math.ceil(list.length / SEARCH_PAGE_SIZE));
  const page = Math.min(totalPages - 1, Math.max(0, Math.floor(Number(requestedPage) || 0)));
  const start = page * SEARCH_PAGE_SIZE;
  return {
    items: list.slice(start, start + SEARCH_PAGE_SIZE),
    start,
    page,
    totalPages,
    total: list.length,
  };
}

function buildMusicSearchContainer(query, tracks, page = 0, platform = 'youtube') {
  const safeQuery = truncateText(String(query || '').replace(/`/g, "'"), 80);
  const pg = paginateTracks(tracks, page);
  const lines = pg.items.map((track, idx) => {
    const num = String(pg.start + idx + 1).padStart(2, '0');
    const title = escapeLinkLabel(truncateText(track.title, 58));
    const uploader = track.uploader ? ` · ${truncateText(track.uploader, 26)}` : '';
    return `\`${num}\` [${title}](${track.webpageUrl}) · \`${formatDuration(track.durationSec)}\`${uploader}`;
  });

  return buildContainer({
    color: COLORS.BRAND,
    header: `## Search Results · ${getPlatformDisplay(platform)}\nQuery: \`${safeQuery}\``,
    sections: [lines.length > 0 ? lines.join('\n') : 'No tracks found on this platform. Switch platform or try **Search Again**.'],
    footer: `Page ${pg.page + 1}/${pg.totalPages} · ${pg.total} result(s) · Expires in 2m`,
  });
}

function buildMusicSearchComponents(sessionId, tracks, page = 0, platform = 'youtube') {
  const pg = paginateTracks(tracks, page);
  const rows = [];

  if (pg.items.length > 0) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`music_pick:${sessionId}`)
      .setPlaceholder('Select a track to play')
      .addOptions(
        pg.items.map((track, idx) => ({
          label: truncateText(`${pg.start + idx + 1}. ${track.title}`, 95),
          description: truncateText(
            `${formatDuration(track.durationSec)} · ${track.uploader || formatSourceLabel(track.source)}`,
            95
          ),
          value: String(pg.start + idx),
        }))
      );
    rows.push(new ActionRowBuilder().addComponents(select));
  }

  const platformSelect = new StringSelectMenuBuilder()
    .setCustomId(`music_search_platform:${sessionId}`)
    .setPlaceholder('Switch search platform')
    .addOptions(
      SEARCH_PLATFORMS.map((p) => ({
        label: p.label,
        value: p.value,
        default: p.value === (platform || 'youtube'),
      }))
    );
  rows.push(new ActionRowBuilder().addComponents(platformSelect));

  const buttons = [];
  if (pg.totalPages > 1) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`music_search_page:${sessionId}:prev:${Math.max(0, pg.page - 1)}`)
        .setLabel('Prev')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(pg.page <= 0),
      new ButtonBuilder()
        .setCustomId('music_search_ind')
        .setLabel(`${pg.page + 1}/${pg.totalPages}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`music_search_page:${sessionId}:next:${Math.min(pg.totalPages - 1, pg.page + 1)}`)
        .setLabel('Next')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(pg.page >= pg.totalPages - 1)
    );
  }
  buttons.push(
    new ButtonBuilder()
      .setCustomId(`music_search_again:${sessionId}`)
      .setLabel('Search Again')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`music_pick_cancel:${sessionId}`)
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Secondary)
  );
  rows.push(new ActionRowBuilder().addComponents(buttons));

  return rows;
}

function buildMusicControlRow(isPaused = false, upcomingCount = 0) {
  const buttons = [
    new ButtonBuilder()
      .setCustomId('music_pause')
      .setLabel(isPaused ? 'Resume' : 'Pause')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_skip')
      .setLabel('Skip')
      .setStyle(ButtonStyle.Primary),
  ];

  if (Number(upcomingCount) > 2) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId('music_shuffle')
        .setLabel('Shuffle')
        .setStyle(ButtonStyle.Secondary)
    );
  }

  buttons.push(
    new ButtonBuilder()
      .setCustomId('music_stop')
      .setLabel('Stop')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('music_add_song')
      .setLabel('+ Add Song')
      .setStyle(ButtonStyle.Success)
  );

  return new ActionRowBuilder().addComponents(buttons);
}

function buildMusicQuickSelect(autoplayEnabled = false) {
  const select = new StringSelectMenuBuilder()
    .setCustomId('music_quick')
    .setPlaceholder('Audio controls')
    .addOptions([
      { label: 'Volume 15%', value: 'vol_15' },
      { label: 'Volume 25%', value: 'vol_25' },
      { label: 'Volume 50%', value: 'vol_50' },
      { label: 'Volume 100%', value: 'vol_100' },
      { label: 'Loop: Off', value: 'loop_off' },
      { label: 'Loop: Track', value: 'loop_track' },
      { label: 'Loop: Queue', value: 'loop_queue' },
      { label: autoplayEnabled ? 'Autoplay: Turn Off' : 'Autoplay: Turn On', value: 'autoplay_toggle' },
      { label: 'Replay Current Track', value: 'replay_current' },
      { label: 'Play Previous Track', value: 'play_previous' },
      { label: 'Show Lyrics', value: 'show_lyrics' },
    ]);

  return new ActionRowBuilder().addComponents(select);
}

module.exports = {
  SEARCH_PAGE_SIZE,
  SEARCH_PLATFORMS,
  buildIdleConfirmPayload,
  buildIdleExtendedPayload,
  buildLiveNowPlayingPayload,
  buildMusicControlRow,
  buildMusicQuickSelect,
  buildMusicSearchComponents,
  buildMusicSearchContainer,
  buildMusicTrackContainer,
  buildPlaybackBar,
  buildPlaybackEndedPayload,
  buildQueueFinishedPayload,
  buildQueueManageSelect,
  buildRequestChannelIdlePayload,
  createSearchSession,
  deleteSearchSession,
  escapeLinkLabel,
  formatSourceLabel,
  getSearchSession,
  updateSearchSession,
};
