'use strict';

const { SlashCommandBuilder } = require('discord.js');
const {
  enqueue,
  getQueue,
  isDirectUrl,
  removeTrack,
  searchTracks,
  setLoop,
  setNowPlayingMessage,
  setVolume,
  shuffle,
  skip,
  stop,
  togglePause,
} = require('../music/manager');
const {
  buildLiveNowPlayingPayload,
  buildMusicSearchComponents,
  buildMusicSearchContainer,
  createSearchSession,
} = require('../features/musicUi');
const { EPHEMERAL, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('music')
    .setDescription('Play and control music in voice channels.')
    .addSubcommand((sub) =>
      sub
        .setName('play')
        .setDescription('Play a song or add it to the queue.')
        .addStringOption((opt) =>
          opt
            .setName('query')
            .setDescription('Song title or YouTube/SoundCloud URL.')
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('pause').setDescription('Pause or resume the current track.')
    )
    .addSubcommand((sub) =>
      sub.setName('skip').setDescription('Skip the current track.')
    )
    .addSubcommand((sub) =>
      sub.setName('stop').setDescription('Stop playback, clear queue, and leave voice.')
    )
    .addSubcommand((sub) =>
      sub.setName('queue').setDescription('Show the live player and full track queue.')
    )
    .addSubcommand((sub) =>
      sub.setName('nowplaying').setDescription('Show the currently playing track.')
    )
    .addSubcommand((sub) =>
      sub.setName('shuffle').setDescription('Shuffle upcoming tracks in the queue.')
    )
    .addSubcommand((sub) =>
      sub
        .setName('volume')
        .setDescription('View or adjust playback volume (1–150%).')
        .addIntegerOption((opt) =>
          opt
            .setName('percent')
            .setDescription('Volume level 1–150 (leave blank to view current).')
            .setMinValue(1)
            .setMaxValue(150)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('loop')
        .setDescription('Set loop mode for playback.')
        .addStringOption((opt) =>
          opt
            .setName('mode')
            .setDescription('Loop mode')
            .setRequired(true)
            .addChoices(
              { name: 'Off', value: 'off' },
              { name: 'Track', value: 'track' },
              { name: 'Queue', value: 'queue' }
            )
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove an upcoming track from the queue.')
        .addIntegerOption((opt) =>
          opt
            .setName('position')
            .setDescription('Queue position to remove (1–100).')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(100)
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'play') {
      const query = interaction.options.getString('query', true);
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
          const paused = queue?.player?.state?.status === 'paused';
          const edited = await interaction.editReply(
            buildLiveNowPlayingPayload({
              queue,
              guild: interaction.guild,
              paused,
              addedTrack: result.startedImmediately ? null : result.track,
              addedPosition: result.position,
            })
          );
          setNowPlayingMessage(interaction.guildId, edited);
          return;
        }

        const tracks = await searchTracks(trimmed, interaction.user.tag, 25);
        const sessionId = createSearchSession({
          ownerId: interaction.user.id,
          guildId: interaction.guildId,
          query: trimmed,
          tracks,
        });
        await interaction.editReply(
          v2Payload({
            container: buildMusicSearchContainer(trimmed, tracks, 0),
            actionRows: buildMusicSearchComponents(sessionId, tracks, 0),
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
      const percent = interaction.options.getInteger('percent');
      if (percent === null) {
        await interaction.reply({ content: `Volume: \`${queue.volume ?? 100}%\``, flags: EPHEMERAL });
        return;
      }
      const updated = setVolume(interaction.guildId, percent);
      await interaction.reply({ content: `Volume set to \`${updated}%\`.` });
      return;
    }

    if (sub === 'loop') {
      const mode = interaction.options.getString('mode', true);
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
      const position = interaction.options.getInteger('position', true);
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
      await interaction.reply(buildLiveNowPlayingPayload({ queue, guild: interaction.guild, track }));
      const msg = await interaction.fetchReply().catch(() => null);
      if (msg) setNowPlayingMessage(interaction.guildId, msg);
      return;
    }

    const paused = queue.player?.state?.status === 'paused';
    await interaction.reply(buildLiveNowPlayingPayload({ queue, guild: interaction.guild, paused }));
    const msg = await interaction.fetchReply().catch(() => null);
    if (msg) setNowPlayingMessage(interaction.guildId, msg);
  },
};
