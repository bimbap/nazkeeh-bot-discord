'use strict';

const { SlashCommandBuilder } = require('discord.js');
const {
  enqueue,
  getQueue,
  isDirectUrl,
  removeTrack,
  searchTracks,
  setLoop,
  setVolume,
  shuffle,
  skip,
  stop,
  togglePause,
} = require('../music/manager');
const {
  buildMusicControlRow,
  buildMusicQuickSelect,
  buildMusicSearchComponents,
  buildMusicSearchContainer,
  buildMusicTrackContainer,
  createSearchSession,
  formatSourceLabel,
} = require('../features/musicUi');
const { formatDuration } = require('../utils/format');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('music')
    .setDescription('Play and control music in voice channels.')
    .addStringOption((opt) =>
      opt
        .setName('action')
        .setDescription('Music action')
        .setRequired(true)
        .addChoices(
          { name: 'Play', value: 'play' },
          { name: 'Pause / Resume', value: 'pause' },
          { name: 'Skip', value: 'skip' },
          { name: 'Stop', value: 'stop' },
          { name: 'Queue', value: 'queue' },
          { name: 'Now Playing', value: 'nowplaying' },
          { name: 'Shuffle', value: 'shuffle' },
          { name: 'Volume', value: 'volume' },
          { name: 'Loop: Off', value: 'loop_off' },
          { name: 'Loop: Track', value: 'loop_track' },
          { name: 'Loop: Queue', value: 'loop_queue' },
          { name: 'Remove', value: 'remove' }
        )
    )
    .addStringOption((opt) =>
      opt.setName('query').setDescription('Song title or URL (for Play).')
    )
    .addIntegerOption((opt) =>
      opt
        .setName('number')
        .setDescription('Volume 1–150 (Volume) or queue position (Remove).')
        .setMinValue(1)
        .setMaxValue(150)
    ),

  async execute(interaction) {
    const sub = interaction.options.getString('action', true);

    if (sub === 'play') {
      const query = interaction.options.getString('query');
      const trimmed = String(query || '').trim();
      if (!trimmed) {
        await interaction.reply({
          content: 'Provide a song title or URL in `query`.',
          flags: EPHEMERAL,
        });
        return;
      }

      const voiceChannel = interaction.member?.voice?.channel;
      if (!voiceChannel) {
        await interaction.reply({ content: 'Join a voice channel first.', flags: EPHEMERAL });
        return;
      }

      const existingQueue = getQueue(interaction.guildId);
      const botVoiceId = interaction.guild.members.me?.voice?.channelId;
      if (existingQueue && botVoiceId && voiceChannel.id !== botVoiceId) {
        await interaction.reply({
          content: `Join the same voice channel as the bot (<#${botVoiceId}>) to queue music.`,
          flags: EPHEMERAL,
        });
        return;
      }

      await interaction.deferReply();

      try {
        if (isDirectUrl(trimmed)) {
          const result = await enqueue(
            interaction.guild,
            voiceChannel,
            interaction.channel,
            trimmed,
            interaction.user.tag
          );
          const queue = getQueue(interaction.guildId);
          const container = buildMusicTrackContainer({
            result,
            queue,
            voiceChannelName: voiceChannel.name,
            requesterName: interaction.user.username,
          });
          const rows = result.startedImmediately ? [buildMusicControlRow(), buildMusicQuickSelect()] : [];
          await interaction.editReply(v2Payload({ container, actionRows: rows }));
          return;
        }

        const tracks = await searchTracks(trimmed, interaction.user.tag, 5);
        const sessionId = createSearchSession({
          ownerId: interaction.user.id,
          guildId: interaction.guildId,
          query: trimmed,
          tracks,
        });
        await interaction.editReply(
          v2Payload({
            container: buildMusicSearchContainer(trimmed, tracks),
            actionRows: buildMusicSearchComponents(sessionId, tracks),
          })
        );
      } catch (error) {
        await interaction.editReply({ content: `Playback failed: ${error.message}` });
      }
      return;
    }

    if (sub === 'pause') {
      const state = togglePause(interaction.guildId);
      await interaction.reply({
        content: state === 'paused' ? 'Paused.' : state === 'resumed' ? 'Resumed.' : 'Nothing playing.',
        flags: state ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'skip') {
      const skipped = skip(interaction.guildId);
      await interaction.reply({
        content: skipped ? `Skipped **${skipped.title}**.` : 'Nothing playing.',
        flags: skipped ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'stop') {
      const stopped = stop(interaction.guildId);
      await interaction.reply({
        content: stopped ? 'Stopped and disconnected.' : 'Not in a voice channel.',
        flags: stopped ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'volume') {
      const queue = getQueue(interaction.guildId);
      if (!queue) {
        await interaction.reply({ content: 'No active session.', flags: EPHEMERAL });
        return;
      }
      const percent = interaction.options.getInteger('number');
      if (percent === null) {
        await interaction.reply({ content: `Volume: \`${queue.volume ?? 100}%\``, flags: EPHEMERAL });
        return;
      }
      const updated = setVolume(interaction.guildId, percent);
      await interaction.reply({ content: `Volume set to \`${updated}%\`.` });
      return;
    }

    if (sub.startsWith('loop_')) {
      const mode = sub.slice(5);
      const updated = setLoop(interaction.guildId, mode);
      await interaction.reply({
        content: updated ? `Loop: \`${updated.toUpperCase()}\`` : 'No active session.',
        flags: updated ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'shuffle') {
      const count = shuffle(interaction.guildId);
      if (count === null) {
        await interaction.reply({ content: 'No active queue.', flags: EPHEMERAL });
        return;
      }
      await interaction.reply({
        content: count === 0 ? 'Need at least 2 upcoming tracks.' : `Shuffled \`${count}\` track(s).`,
        flags: count === 0 ? EPHEMERAL : undefined,
      });
      return;
    }

    if (sub === 'remove') {
      const position = interaction.options.getInteger('number');
      if (position === null) {
        await interaction.reply({ content: 'Provide a track position in `number`.', flags: EPHEMERAL });
        return;
      }
      const removed = removeTrack(interaction.guildId, position);
      await interaction.reply({
        content: removed
          ? `Removed **${removed.title}** (\`#${position}\`).`
          : `Invalid position \`#${position}\`.`,
        flags: removed ? undefined : EPHEMERAL,
      });
      return;
    }

    const queue = getQueue(interaction.guildId);
    if (!queue || (!queue.current && queue.tracks.length === 0)) {
      await interaction.reply({ content: 'Queue is empty.', flags: EPHEMERAL });
      return;
    }

    if (sub === 'nowplaying') {
      const track = queue.current;
      if (!track) {
        await interaction.reply({ content: 'Nothing is playing right now.', flags: EPHEMERAL });
        return;
      }
      const container = buildContainer({
        color: COLORS.MUSIC,
        header: `## Now Playing\n[${track.title}](${track.webpageUrl})`,
        thumbnailUrl: track.thumbnail,
        sections: [
          `\`${formatDuration(track.durationSec)}\` · ${formatSourceLabel(track.source)} · Vol \`${queue.volume ?? 100}%\` · Loop \`${queue.loopMode.toUpperCase()}\``,
        ],
        footer: `${queue.tracks.length} queued · ${track.requestedBy}`,
      });
      await interaction.reply(v2Payload({ container, actionRows: [buildMusicControlRow(), buildMusicQuickSelect()] }));
      return;
    }

    const nowLine = queue.current
      ? `[${queue.current.title}](${queue.current.webpageUrl}) · \`${formatDuration(queue.current.durationSec)}\``
      : 'None';
    const upcoming = queue.tracks
      .slice(0, 10)
      .map((t, i) => `\`${String(i + 1).padStart(2, '0')}\` [${t.title}](${t.webpageUrl}) · \`${formatDuration(t.durationSec)}\``);
    const extra = queue.tracks.length > 10 ? `\n+${queue.tracks.length - 10} more` : '';

    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## Queue · Loop ${queue.loopMode.toUpperCase()}`,
      sections: [
        `**Playing**\n${nowLine}`,
        upcoming.length > 0 ? `**Up Next**\n${upcoming.join('\n')}${extra}` : 'No upcoming tracks.',
      ],
      footer: `${queue.tracks.length} queued · Vol ${queue.volume ?? 100}%`,
    });

    await interaction.reply(v2Payload({ container, actionRows: [buildMusicControlRow(), buildMusicQuickSelect()] }));
  },
};
