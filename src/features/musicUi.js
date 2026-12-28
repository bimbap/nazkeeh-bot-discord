'use strict';

const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
} = require('discord.js');
const { formatDuration } = require('../utils/format');
const { COLORS, buildContainer } = require('../ui/v2');

const SEARCH_TTL_MS = 60_000;
const MAX_SESSIONS = 200;
const searchSessions = new Map();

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

function createSearchSession({ ownerId, guildId, query, tracks }) {
  const now = Date.now();
  pruneSearchSessions(now);
  const id = crypto.randomBytes(5).toString('hex');
  searchSessions.set(id, {
    id,
    ownerId,
    guildId,
    query: String(query || '').trim(),
    tracks: Array.isArray(tracks) ? tracks : [],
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

function deleteSearchSession(id) {
  return searchSessions.delete(id);
}

function truncateText(value, max) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function formatSourceLabel(source) {
  return source ? source.charAt(0).toUpperCase() + source.slice(1) : 'Audio';
}

function buildMusicTrackContainer({ result, queue, voiceChannelName, requesterName }) {
  return buildContainer({
    color: result.startedImmediately ? COLORS.MUSIC : COLORS.BRAND,
    header: `## ${result.startedImmediately ? 'Now Playing' : `Queued #${result.position}`}\n[${result.track.title}](${result.track.webpageUrl})`,
    thumbnailUrl: result.track.thumbnail,
    sections: [
      `\`${formatDuration(result.track.durationSec)}\` · ${formatSourceLabel(result.track.source)} · Vol \`${queue?.volume ?? 100}%\` · Loop \`${(queue?.loopMode || 'off').toUpperCase()}\``,
    ],
    footer: `${voiceChannelName} · Requested by ${requesterName}`,
  });
}

function buildMusicSearchContainer(query, tracks) {
  const safeQuery = truncateText(String(query || '').replace(/`/g, "'"), 80);
  const lines = tracks.map((track, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    const title = truncateText(track.title, 60);
    const uploader = track.uploader ? ` · ${truncateText(track.uploader, 28)}` : '';
    return `\`${num}\` [${title}](${track.webpageUrl}) · \`${formatDuration(track.durationSec)}\`${uploader}`;
  });

  return buildContainer({
    color: COLORS.BRAND,
    header: `## Search Results\nQuery: \`${safeQuery}\``,
    sections: [lines.join('\n')],
    footer: 'Select a track below · Expires in 60s',
  });
}

function buildMusicSearchComponents(sessionId, tracks) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(`music_pick:${sessionId}`)
    .setPlaceholder('Select a track to play')
    .addOptions(
      tracks.map((track, idx) => ({
        label: truncateText(`${idx + 1}. ${track.title}`, 95),
        description: truncateText(
          `${formatDuration(track.durationSec)} · ${track.uploader || formatSourceLabel(track.source)}`,
          95
        ),
        value: String(idx),
      }))
    );

  const cancelRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`music_pick_cancel:${sessionId}`)
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Secondary)
  );

  return [new ActionRowBuilder().addComponents(select), cancelRow];
}

function buildMusicControlRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('music_pause')
      .setLabel('Pause')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_skip')
      .setLabel('Skip')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('music_shuffle')
      .setLabel('Shuffle')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_stop')
      .setLabel('Stop')
      .setStyle(ButtonStyle.Danger)
  );
}

function buildMusicQuickSelect() {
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
    ]);

  return new ActionRowBuilder().addComponents(select);
}

module.exports = {
  buildMusicControlRow,
  buildMusicQuickSelect,
  buildMusicSearchComponents,
  buildMusicSearchContainer,
  buildMusicTrackContainer,
  createSearchSession,
  deleteSearchSession,
  formatSourceLabel,
  getSearchSession,
};
