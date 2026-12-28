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
    .addSubcommand((sub) =>
      sub
        .setName('play')
        .setDescription('Play a song or add it to the queue.')
        .addStringOption((opt) =>
          opt.setName('query').setDescription('Song title or direct URL.').setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName('pause').setDescription('Pause or resume playback.'))
    .addSubcommand((sub) => sub.setName('skip').setDescription('Skip the currently playing track.'))
    .addSubcommand((sub) => sub.setName('stop').setDescription('Stop playback, clear queue & leave voice.'))
    .addSubcommand((sub) =>
      sub
        .setName('volume')
        .setDescription('View or change live playback volume (1-150%).')
        .addIntegerOption((opt) =>
          opt.setName('percent').setDescription('Volume percentage (1-150).').setMinValue(1).setMaxValue(150)
        )
    )
    .addSubcommand((sub) => sub.setName('queue').setDescription('Display the current music queue.'))
    .addSubcommand((sub) => sub.setName('nowplaying').setDescription('Show currently playing track details.'))
    .addSubcommand((sub) =>
      sub
        .setName('loop')
        .setDescription('Set music loop mode.')
        .addStringOption((opt) =>
          opt
            .setName('mode')
            .setDescription('Loop behavior.')
            .setRequired(true)
            .addChoices(
              { name: 'Off', value: 'off' },
              { name: 'Current Track', value: 'track' },
              { name: 'Whole Queue', value: 'queue' }
            )
        )
    )
    .addSubcommand((sub) => sub.setName('shuffle').setDescription('Shuffle upcoming tracks in the queue.'))
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove an upcoming track by queue position.')
        .addIntegerOption((opt) =>
          opt.setName('position').setDescription('1-based position shown in /music queue.').setMinValue(1).setRequired(true)
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'play') {
      const voiceChannel = interaction.member?.voice?.channel;
      if (!voiceChannel) {
        await interaction.reply({ content: 'Join a voice channel first before using `/music play`.', flags: EPHEMERAL });
        return;
      }

      await interaction.deferReply();
      const query = interaction.options.getString('query', true);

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
      const percent = interaction.options.getInteger('percent');
      if (percent === null) {
        await interaction.reply({ content: `🔊 Current volume: **${queue.volume ?? 100}%**`, flags: EPHEMERAL });
        return;
      }
      const updated = setVolume(interaction.guildId, percent);
      await interaction.reply({ content: `🔊 Volume set to **${updated}%**.` });
      return;
    }

    if (sub === 'loop') {
      const mode = interaction.options.getString('mode', true);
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
      const position = interaction.options.getInteger('position', true);
      const removed = removeTrack(interaction.guildId, position);
      await interaction.reply({
        content: removed
          ? `🗑️ Removed **${removed.title}** (position \`#${position}\`).`
          : `Invalid position \`#${position}\`. Check \`/music queue\`.`,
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
