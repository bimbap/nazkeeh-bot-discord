'use strict';

const { SlashCommandBuilder } = require('discord.js');
const {
  enqueue,
  getQueue,
  removeTrack,
  setLoop,
  setVolume,
  shuffle,
  skip,
  stop,
  togglePause,
} = require('../music/manager');
const { buildMusicControlRow, buildMusicQuickSelect } = require('../features/musicUi');
const { formatDuration } = require('../utils/format');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

function formatSourceLabel(source) {
  return source ? source.charAt(0).toUpperCase() + source.slice(1) : 'Audio';
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('music')
    .setDescription('Play and control music in voice channels.')
    .addStringOption((opt) =>
      opt
        .setName('action')
        .setDescription('Pick a music action')
        .setRequired(true)
        .addChoices(
          { name: 'Play — Play song or URL (fill query)', value: 'play' },
          { name: 'Pause / Resume', value: 'pause' },
          { name: 'Skip — Next track', value: 'skip' },
          { name: 'Stop — Disconnect & clear', value: 'stop' },
          { name: 'Queue — Show queue', value: 'queue' },
          { name: 'Now Playing — Current track', value: 'nowplaying' },
          { name: 'Shuffle — Shuffle queue', value: 'shuffle' },
          { name: 'Volume — Set 1-150% (fill number)', value: 'volume' },
          { name: 'Loop: Off', value: 'loop_off' },
          { name: 'Loop: Current Track', value: 'loop_track' },
          { name: 'Loop: Whole Queue', value: 'loop_queue' },
          { name: 'Remove — Remove track # (fill number)', value: 'remove' }
        )
    )
    .addStringOption((opt) =>
      opt.setName('query').setDescription('Song title or direct URL (for Play).')
    )
    .addIntegerOption((opt) =>
      opt
        .setName('number')
        .setDescription('Volume % (1-150) for Volume, or position # for Remove.')
        .setMinValue(1)
        .setMaxValue(150)
    ),

  async execute(interaction) {
    const sub = interaction.options.getString('action', true);

    if (sub === 'play') {
      const query = interaction.options.getString('query');
      if (!query || !query.trim()) {
        await interaction.reply({
          content: 'Isi opsi `query` dulu ya, contoh: `/music action:Play query:RADWIMPS Yuzutsu`',
          flags: EPHEMERAL,
        });
        return;
      }

      const voiceChannel = interaction.member?.voice?.channel;
      if (!voiceChannel) {
        await interaction.reply({ content: 'Join a voice channel first before using `/music`.', flags: EPHEMERAL });
        return;
      }

      await interaction.deferReply();

      try {
        const result = await enqueue(
          interaction.guild,
          voiceChannel,
          interaction.channel,
          query,
          interaction.user.tag
        );
        const queue = getQueue(interaction.guildId);
        const container = buildContainer({
          color: result.startedImmediately ? COLORS.MUSIC : COLORS.BRAND,
          header: `## ${result.startedImmediately ? '🎧 Now Playing' : `➕ Added to Queue (#${result.position})`}\n**[${result.track.title}](${result.track.webpageUrl})**`,
          thumbnailUrl: result.track.thumbnail,
          sections: [
            `**Duration:** \`${formatDuration(result.track.durationSec)}\` • **Source:** \`${formatSourceLabel(result.track.source)}\`\n**Volume:** \`${queue?.volume ?? 100}%\` • **Loop:** \`${(queue?.loopMode || 'off').toUpperCase()}\`\n**Requested by:** ${interaction.user}`,
          ],
          footer: `Voice: ${voiceChannel.name}`,
        });

        const rows = result.startedImmediately ? [buildMusicControlRow(), buildMusicQuickSelect()] : [];
        await interaction.editReply(v2Payload({ container, actionRows: rows }));
      } catch (error) {
        await interaction.editReply({ content: `Unable to play track: ${error.message}` });
      }
      return;
    }

    if (sub === 'pause') {
      const state = togglePause(interaction.guildId);
      await interaction.reply({
        content: state === 'paused' ? '⏸️ Playback paused.' : state === 'resumed' ? '▶️ Playback resumed.' : 'Nothing is currently playing.',
        flags: state ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'skip') {
      const skipped = skip(interaction.guildId);
      await interaction.reply({
        content: skipped ? `⏭️ Skipped **${skipped.title}**.` : 'Nothing is currently playing.',
        flags: skipped ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'stop') {
      const stopped = stop(interaction.guildId);
      await interaction.reply({
        content: stopped ? '⏹️ Stopped playback and disconnected.' : 'Bot is not in a voice channel.',
        flags: stopped ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'volume') {
      const queue = getQueue(interaction.guildId);
      if (!queue) {
        await interaction.reply({ content: 'No active music session.', flags: EPHEMERAL });
        return;
      }
      const percent = interaction.options.getInteger('number');
      if (percent === null) {
        await interaction.reply({ content: `🔊 Current volume: **${queue.volume ?? 100}%**`, flags: EPHEMERAL });
        return;
      }
      const updated = setVolume(interaction.guildId, percent);
      await interaction.reply({ content: `🔊 Volume set to **${updated}%**.` });
      return;
    }

    if (sub.startsWith('loop_')) {
      const mode = sub.slice(5);
      const updated = setLoop(interaction.guildId, mode);
      await interaction.reply({
        content: updated ? `🔁 Loop mode set to **${updated.toUpperCase()}**.` : 'No active music session.',
        flags: updated ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'shuffle') {
      const count = shuffle(interaction.guildId);
      if (count === null) {
        await interaction.reply({ content: 'No active music queue.', flags: EPHEMERAL });
        return;
      }
      await interaction.reply({
        content: count === 0 ? 'Add at least 2 upcoming tracks before shuffling.' : `🔀 Shuffled **${count}** upcoming track(s).`,
        flags: count === 0 ? EPHEMERAL : undefined,
      });
      return;
    }

    if (sub === 'remove') {
      const position = interaction.options.getInteger('number');
      if (position === null) {
        await interaction.reply({ content: 'Isi opsi `number` dengan nomor urut lagu di queue.', flags: EPHEMERAL });
        return;
      }
      const removed = removeTrack(interaction.guildId, position);
      await interaction.reply({
        content: removed
          ? `🗑️ Removed **${removed.title}** (position \`#${position}\`).`
          : `Invalid position \`#${position}\`. Check \`/music action:Queue\`.`,
        flags: removed ? undefined : EPHEMERAL,
      });
      return;
    }

    const queue = getQueue(interaction.guildId);
    if (!queue || (!queue.current && queue.tracks.length === 0)) {
      await interaction.reply({ content: 'The music queue is empty.', flags: EPHEMERAL });
      return;
    }

    if (sub === 'nowplaying') {
      const track = queue.current;
      const container = buildContainer({
        color: COLORS.MUSIC,
        header: `## 🎧 Now Playing\n**[${track.title}](${track.webpageUrl})**`,
        thumbnailUrl: track.thumbnail,
        sections: [
          `**Duration:** \`${formatDuration(track.durationSec)}\` • **Source:** \`${formatSourceLabel(track.source)}\`\n**Volume:** \`${queue.volume ?? 100}%\` • **Loop:** \`${queue.loopMode.toUpperCase()}\` • **Upcoming:** \`${queue.tracks.length}\`\n**Requested by:** ${track.requestedBy}`,
        ],
        footer: 'Use buttons or dropdown below to control playback',
      });
      await interaction.reply(v2Payload({ container, actionRows: [buildMusicControlRow(), buildMusicQuickSelect()] }));
      return;
    }

    const nowLine = queue.current
      ? `**[${queue.current.title}](${queue.current.webpageUrl})** (\`${formatDuration(queue.current.durationSec)}\`)`
      : 'None';
    const upcoming = queue.tracks
      .slice(0, 10)
      .map((t, i) => `\`${String(i + 1).padStart(2, '0')}.\` [${t.title}](${t.webpageUrl}) — \`${formatDuration(t.durationSec)}\``);
    const extra = queue.tracks.length > 10 ? `\n*...and ${queue.tracks.length - 10} more track(s).*` : '';

    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## 🎶 Music Queue • Loop: ${queue.loopMode.toUpperCase()}`,
      sections: [
        `**Now Playing:**\n${nowLine}`,
        upcoming.length > 0 ? `**Up Next:**\n${upcoming.join('\n')}${extra}` : '*No upcoming tracks in queue.*',
      ],
      footer: `${queue.tracks.length} upcoming • Volume: ${queue.volume ?? 100}%`,
    });

    await interaction.reply(v2Payload({ container, actionRows: [buildMusicControlRow(), buildMusicQuickSelect()] }));
  },
};
