'use strict';

const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const {
  enqueue,
  getQueue,
  isDirectUrl,
  joinVoice,
  leaveVoice,
  moveTrackToTop,
  playPrevious,
  removeTrack,
  replayCurrent,
  searchTracks,
  setLoop,
  setNowPlayingMessage,
  setVolume,
  shuffle,
  skip,
  syncNowPlayingMessage,
  toggleAutoplay,
  togglePause,
} = require('../music/manager');
const {
  buildLiveNowPlayingPayload,
  buildMusicSearchComponents,
  buildMusicSearchContainer,
  createSearchSession,
} = require('../features/musicUi');
const {
  buildLyricsPayload,
  createLyricsSession,
  fetchLyrics,
} = require('../features/lyrics');
const { EPHEMERAL, v2Payload } = require('../ui/v2');

function canControlMusicSlash(interaction) {
  const botVoiceId = interaction.guild?.members?.me?.voice?.channelId;
  if (!botVoiceId) return { ok: true, botVoiceId: null };
  const userVoiceId = interaction.member?.voice?.channelId;
  const canMove = Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.MoveMembers));
  if (userVoiceId === botVoiceId || canMove) return { ok: true, botVoiceId };
  return { ok: false, botVoiceId };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('music')
    .setDescription('Play and control music in voice channels.')
    .addSubcommand((sub) =>
      sub
        .setName('join')
        .setDescription('Join your current voice channel (or a chosen VC).')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Voice channel to join (default: your current VC).')
            .addChannelTypes(ChannelType.GuildVoice)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('leave').setDescription('Disconnect the bot from voice (stops music and TTS).')
    )
    .addSubcommand((sub) =>
      sub
        .setName('play')
        .setDescription('Play a song or URL (Spotify, Apple Music, YT Music, SoundCloud, JOOX, Deezer, YT).')
        .addStringOption((opt) =>
          opt
            .setName('query')
            .setDescription('Song title or platform URL.')
            .setRequired(true)
        )
        .addStringOption((opt) =>
          opt
            .setName('platform')
            .setDescription('Preferred search platform for keyword queries (default: YouTube).')
            .addChoices(
              { name: 'YouTube', value: 'youtube' },
              { name: 'SoundCloud', value: 'soundcloud' },
              { name: 'YT Music', value: 'ytmusic' },
              { name: 'Deezer', value: 'deezer' },
              { name: 'Apple Music', value: 'apple' }
            )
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
            .setDescription('Queue position to remove (1–500).')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(500)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('autoplay')
        .setDescription('Toggle related-track autoplay when the queue ends.')
        .addBooleanOption((opt) =>
          opt
            .setName('enabled')
            .setDescription('Turn autoplay on or off (leave blank to toggle).')
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('move')
        .setDescription('Move an upcoming track to the top of the queue (#1).')
        .addIntegerOption((opt) =>
          opt
            .setName('position')
            .setDescription('Queue position to move to #1 (2–500).')
            .setRequired(true)
            .setMinValue(2)
            .setMaxValue(500)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('replay')
        .setDescription('Replay the current track from the start (or the last track if idle).')
    )
    .addSubcommand((sub) =>
      sub
        .setName('previous')
        .setDescription('Play a recently played track from session history.')
        .addIntegerOption((opt) =>
          opt
            .setName('index')
            .setDescription('History position (1 = most recent, max 10).')
            .setMinValue(1)
            .setMaxValue(10)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('lyrics')
        .setDescription('Show lyrics for the current song or a searched title.')
        .addStringOption((opt) =>
          opt
            .setName('query')
            .setDescription('Song title (leave blank for currently playing track).')
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'join') {
      const targetVc = interaction.options.getChannel('channel') || interaction.member?.voice?.channel;
      if (!targetVc) {
        await interaction.reply({
          content: 'Join a voice channel first or pick one in the `channel` option.',
          flags: EPHEMERAL,
        });
        return;
      }
      await interaction.deferReply({ flags: EPHEMERAL });
      const res = await joinVoice(interaction.guild, targetVc, interaction.channel);
      if (!res.ok) {
        await interaction.editReply({ content: res.error });
        return;
      }
      await interaction.editReply({
        content: res.alreadyConnected
          ? `Already connected to ${targetVc}.`
          : `Connected to ${targetVc}. Auto-TTS is ready in VC chat, or queue tracks with \`/music play\`.`,
      });
      return;
    }

    if (sub === 'leave') {
      const botVoiceId = interaction.guild.members.me?.voice?.channelId;
      const userVoiceId = interaction.member?.voice?.channelId;
      const canMove = Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.MoveMembers));
      if (botVoiceId && userVoiceId !== botVoiceId && !canMove) {
        await interaction.reply({
          content: `Join <#${botVoiceId}> to disconnect the bot.`,
          flags: EPHEMERAL,
        });
        return;
      }
      const left = leaveVoice(interaction.guildId);
      await interaction.reply({
        content: left ? 'Disconnected from voice.' : 'Not in a voice channel.',
        flags: left ? undefined : EPHEMERAL,
      });
      return;
    }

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
          const payload = buildLiveNowPlayingPayload({
            queue,
            guild: interaction.guild,
            paused,
            addedTrack: result.startedImmediately ? null : result.track,
            addedPosition: result.position,
            addedCount: result.addedCount || 1,
            playlistName: result.playlistName || null,
          });
          if (queue?.persistentCardMessage) {
            await syncNowPlayingMessage(interaction.guildId, payload);
            await interaction.editReply({
              content: (result.addedCount || 1) > 1
                ? `Queued \`${result.addedCount}\` track(s) from **${result.playlistName || 'Playlist'}** in <#${queue.persistentCardMessage.channelId}>.`
                : result.startedImmediately
                  ? `Now playing **${result.track.title}** in <#${queue.persistentCardMessage.channelId}>.`
                  : `Queued \`#${result.position}\` — **${result.track.title}** in <#${queue.persistentCardMessage.channelId}>.`,
            });
            return;
          }
          const edited = await interaction.editReply(payload);
          setNowPlayingMessage(interaction.guildId, edited);
          return;
        }

        const platform = interaction.options.getString('platform') || 'youtube';
        const tracks = await searchTracks(trimmed, interaction.user.tag, 25, platform);
        const sessionId = createSearchSession({
          ownerId: interaction.user.id,
          guildId: interaction.guildId,
          query: trimmed,
          tracks,
          platform,
        });
        await interaction.editReply(
          v2Payload({
            container: buildMusicSearchContainer(trimmed, tracks, 0, platform),
            actionRows: buildMusicSearchComponents(sessionId, tracks, 0, platform),
          })
        );
      } catch (error) {
        await interaction.editReply({ content: `Playback failed: ${error.message}` });
      }
      return;
    }

    if (sub === 'pause') {
      const access = canControlMusicSlash(interaction);
      if (!access.ok) {
        await interaction.reply({ content: `Join <#${access.botVoiceId}> to control playback.`, flags: EPHEMERAL });
        return;
      }
      const state = togglePause(interaction.guildId);
      await interaction.reply({
        content: state === 'paused' ? 'Paused.' : state === 'resumed' ? 'Resumed.' : 'Nothing playing.',
        flags: state ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'skip') {
      const access = canControlMusicSlash(interaction);
      if (!access.ok) {
        await interaction.reply({ content: `Join <#${access.botVoiceId}> to control playback.`, flags: EPHEMERAL });
        return;
      }
      const skipped = skip(interaction.guildId);
      await interaction.reply({
        content: skipped ? `Skipped **${skipped.title}**.` : 'Nothing playing.',
        flags: skipped ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'stop') {
      const access = canControlMusicSlash(interaction);
      if (!access.ok) {
        await interaction.reply({ content: `Join <#${access.botVoiceId}> to control playback.`, flags: EPHEMERAL });
        return;
      }
      const stopped = leaveVoice(interaction.guildId);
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
        await interaction.reply({ content: `Volume: \`${queue.volume ?? 50}%\``, flags: EPHEMERAL });
        return;
      }
      const access = canControlMusicSlash(interaction);
      if (!access.ok) {
        await interaction.reply({ content: `Join <#${access.botVoiceId}> to control playback.`, flags: EPHEMERAL });
        return;
      }
      const updated = setVolume(interaction.guildId, percent);
      await interaction.reply({ content: `Volume set to \`${updated}%\`.` });
      return;
    }

    if (sub === 'loop') {
      const access = canControlMusicSlash(interaction);
      if (!access.ok) {
        await interaction.reply({ content: `Join <#${access.botVoiceId}> to control playback.`, flags: EPHEMERAL });
        return;
      }
      const mode = interaction.options.getString('mode', true);
      const updated = setLoop(interaction.guildId, mode);
      await interaction.reply({
        content: updated ? `Loop: \`${updated.toUpperCase()}\`` : 'No active session.',
        flags: updated ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'shuffle') {
      const access = canControlMusicSlash(interaction);
      if (!access.ok) {
        await interaction.reply({ content: `Join <#${access.botVoiceId}> to control playback.`, flags: EPHEMERAL });
        return;
      }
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
      const access = canControlMusicSlash(interaction);
      if (!access.ok) {
        await interaction.reply({ content: `Join <#${access.botVoiceId}> to control playback.`, flags: EPHEMERAL });
        return;
      }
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

    if (sub === 'autoplay') {
      const access = canControlMusicSlash(interaction);
      if (!access.ok) {
        await interaction.reply({ content: `Join <#${access.botVoiceId}> to control playback.`, flags: EPHEMERAL });
        return;
      }
      const explicit = interaction.options.getBoolean('enabled');
      const next = toggleAutoplay(interaction.guildId, explicit);
      await interaction.reply({
        content: next === null ? 'No active session.' : `Autoplay: \`${next ? 'ON' : 'OFF'}\``,
        flags: next === null ? EPHEMERAL : undefined,
      });
      return;
    }

    if (sub === 'move') {
      const access = canControlMusicSlash(interaction);
      if (!access.ok) {
        await interaction.reply({ content: `Join <#${access.botVoiceId}> to control playback.`, flags: EPHEMERAL });
        return;
      }
      const position = interaction.options.getInteger('position', true);
      const moved = moveTrackToTop(interaction.guildId, position);
      await interaction.reply({
        content: moved
          ? `Moved **${moved.title}** to \`#1\`.`
          : `Invalid position \`#${position}\` (need at least 2 upcoming tracks).`,
        flags: moved ? undefined : EPHEMERAL,
      });
      return;
    }

    if (sub === 'replay') {
      const access = canControlMusicSlash(interaction);
      if (!access.ok) {
        await interaction.reply({ content: `Join <#${access.botVoiceId}> to control playback.`, flags: EPHEMERAL });
        return;
      }
      await interaction.deferReply();
      const res = await replayCurrent(
        interaction.guild,
        interaction.member?.voice?.channel,
        interaction.channel,
        interaction.user.tag
      );
      if (!res.ok) {
        await interaction.editReply({ content: res.error });
        return;
      }
      await interaction.editReply({
        content: res.mode === 'current'
          ? `Replaying **${res.track.title}** from \`0:00\`.`
          : `Replaying last track: **${res.track.title}**.`,
      });
      return;
    }

    if (sub === 'previous') {
      const access = canControlMusicSlash(interaction);
      if (!access.ok) {
        await interaction.reply({ content: `Join <#${access.botVoiceId}> to control playback.`, flags: EPHEMERAL });
        return;
      }
      const index = interaction.options.getInteger('index') || 1;
      await interaction.deferReply();
      const res = await playPrevious(
        interaction.guild,
        interaction.member?.voice?.channel,
        interaction.channel,
        interaction.user.tag,
        index
      );
      if (!res.ok) {
        await interaction.editReply({ content: res.error });
        return;
      }
      await interaction.editReply({
        content: `Playing previous track (\`#${index}\`): **${res.track.title}**.`,
      });
      return;
    }

    if (sub === 'lyrics') {
      const queryInput = interaction.options.getString('query');
      const queue = getQueue(interaction.guildId);
      const searchTitle = (queryInput && queryInput.trim()) || queue?.current?.title;
      if (!searchTitle) {
        await interaction.reply({
          content: 'Nothing is playing. Provide a song title in `query`.',
          flags: EPHEMERAL,
        });
        return;
      }
      await interaction.deferReply({ flags: EPHEMERAL });
      const result = await fetchLyrics(
        searchTitle,
        queryInput ? 0 : (queue?.current?.durationSec || 0),
        { trackUrl: queryInput ? null : (queue?.current?.webpageUrl || null) }
      );
      if (!result) {
        await interaction.editReply({ content: `No lyrics found for **${searchTitle}**.` });
        return;
      }
      const session = createLyricsSession({ ownerId: interaction.user.id, ...result });
      await interaction.editReply(buildLyricsPayload(session));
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
      const payload = buildLiveNowPlayingPayload({ queue, guild: interaction.guild, track });
      if (queue.persistentCardMessage) {
        await syncNowPlayingMessage(interaction.guildId, payload);
        await interaction.reply({
          content: `Updated player in <#${queue.persistentCardMessage.channelId}>.`,
          flags: EPHEMERAL,
        });
        return;
      }
      await interaction.reply(payload);
      const msg = await interaction.fetchReply().catch(() => null);
      if (msg) setNowPlayingMessage(interaction.guildId, msg);
      return;
    }

    const paused = queue.player?.state?.status === 'paused';
    const payload = buildLiveNowPlayingPayload({ queue, guild: interaction.guild, paused });
    if (queue.persistentCardMessage) {
      await syncNowPlayingMessage(interaction.guildId, payload);
      await interaction.reply({
        content: `Updated player in <#${queue.persistentCardMessage.channelId}>.`,
        flags: EPHEMERAL,
      });
      return;
    }
    await interaction.reply(payload);
    const msg = await interaction.fetchReply().catch(() => null);
    if (msg) setNowPlayingMessage(interaction.guildId, msg);
  },
};
