'use strict';

const {
  ActionRowBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const {
  buildIdleExtendedPayload,
  buildLiveNowPlayingPayload,
  buildMusicSearchComponents,
  buildMusicSearchContainer,
  buildPlaybackEndedPayload,
  createSearchSession,
  deleteSearchSession,
  getSearchSession,
  updateSearchSession,
} = require('../features/musicUi');
const {
  buildLyricsPayload,
  createLyricsSession,
  fetchLyrics,
  getLyricsSession,
  romanizeLyricsPage,
  translateLyricsPage,
} = require('../features/lyrics');
const {
  enqueue,
  enqueueResolvedTrack,
  extendIdleSession,
  getQueue,
  isDirectUrl,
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
  stop,
  syncNowPlayingMessage,
  toggleAutoplay,
  togglePause,
} = require('../music/manager');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

function canControlMusic(interaction) {
  const botVoiceId = interaction.guild.members.me?.voice?.channelId;
  if (!botVoiceId) return true;
  if (interaction.member?.voice?.channelId === botVoiceId) return true;
  if (
    interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) ||
    interaction.memberPermissions?.has(PermissionFlagsBits.MoveMembers)
  ) {
    return true;
  }
  return false;
}

async function handleMusicPickCancel(interaction) {
  const sessionId = interaction.customId.slice('music_pick_cancel:'.length);
  const session = getSearchSession(sessionId);
  if (!session) {
    await interaction.reply({ content: 'This search has expired.', flags: EPHEMERAL });
    return;
  }
  if (interaction.user.id !== session.ownerId) {
    await interaction.reply({ content: 'Only the requester can cancel this search.', flags: EPHEMERAL });
    return;
  }
  deleteSearchSession(sessionId);
  const safeQuery = session.query.slice(0, 80).replace(/`/g, "'");
  await interaction.update(
    v2Payload({
      container: buildContainer({
        color: COLORS.NEUTRAL,
        header: '## Search Cancelled',
        sections: [`Query: \`${safeQuery}\``],
      }),
      actionRows: [],
    })
  );
}

async function handleMusicSearchPage(interaction) {
  const parts = interaction.customId.split(':');
  const sessionId = parts[1];
  const pageStr = parts[parts.length - 1];
  const session = getSearchSession(sessionId);
  if (!session) {
    await interaction.reply({ content: 'This search has expired.', flags: EPHEMERAL });
    return;
  }
  if (interaction.user.id !== session.ownerId) {
    await interaction.reply({ content: 'Only the requester can change pages.', flags: EPHEMERAL });
    return;
  }
  const page = Number.parseInt(pageStr, 10) || 0;
  const activePlatform = session.platform || 'youtube';
  updateSearchSession(sessionId, { page });
  await interaction.update(
    v2Payload({
      container: buildMusicSearchContainer(session.query, session.tracks, page, activePlatform),
      actionRows: buildMusicSearchComponents(sessionId, session.tracks, page, activePlatform),
    })
  );
}

async function handleMusicSearchAgain(interaction) {
  const sessionId = interaction.customId.slice('music_search_again:'.length);
  const session = getSearchSession(sessionId);
  if (!session) {
    await interaction.reply({ content: 'This search has expired.', flags: EPHEMERAL });
    return;
  }
  if (interaction.user.id !== session.ownerId) {
    await interaction.reply({ content: 'Only the requester can search again.', flags: EPHEMERAL });
    return;
  }
  const modal = new ModalBuilder()
    .setCustomId(`music_search_modal:${sessionId}`)
    .setTitle('Search Another Song');
  const input = new TextInputBuilder()
    .setCustomId('query')
    .setLabel('Song title or URL')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(150)
    .setPlaceholder('e.g. RADWIMPS Yuzutsu');
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  await interaction.showModal(modal);
}

async function handleMusicSearchModal(interaction) {
  const sessionId = interaction.customId.slice('music_search_modal:'.length);
  const session = getSearchSession(sessionId);
  if (!session) {
    await interaction.reply({ content: 'This search has expired. Run `/music play` again.', flags: EPHEMERAL });
    return;
  }
  if (interaction.user.id !== session.ownerId) {
    await interaction.reply({ content: 'Only the requester can search again.', flags: EPHEMERAL });
    return;
  }
  const newQuery = String(interaction.fields.getTextInputValue('query') || '').trim();
  if (!newQuery) {
    await interaction.reply({ content: 'Enter a song title or URL.', flags: EPHEMERAL });
    return;
  }

  await interaction.deferUpdate();

  if (isDirectUrl(newQuery)) {
    const voiceChannel = interaction.member?.voice?.channel;
    if (!voiceChannel) {
      await interaction.followUp({ content: 'Join a voice channel first.', flags: EPHEMERAL });
      return;
    }
    const existingQueue = getQueue(interaction.guildId);
    const botVoiceId = interaction.guild.members.me?.voice?.channelId;
    if (existingQueue && botVoiceId && voiceChannel.id !== botVoiceId) {
      await interaction.followUp({
        content: `Join the same voice channel as the bot (<#${botVoiceId}>) to queue music.`,
        flags: EPHEMERAL,
      });
      return;
    }
    deleteSearchSession(sessionId);
    try {
      const result = await enqueue(interaction.guild, voiceChannel, interaction.channel, newQuery, interaction.user.tag);
      const queue = getQueue(interaction.guildId);
      const paused = queue?.player?.state?.status === 'paused';
      const livePayload = buildLiveNowPlayingPayload({
        queue,
        guild: interaction.guild,
        paused,
        addedTrack: result.startedImmediately ? null : result.track,
        addedPosition: result.position,
        addedCount: result.addedCount || 1,
        playlistName: result.playlistName || null,
      });
      if (session.ephemeralPicker || queue?.persistentCardMessage) {
        if (queue?.persistentCardMessage || queue?.nowPlayingMessage) {
          await syncNowPlayingMessage(interaction.guildId, livePayload);
        } else {
          const sent = await interaction.channel?.send(livePayload).catch(() => null);
          if (sent) setNowPlayingMessage(interaction.guildId, sent);
        }
        await interaction.editReply(
          v2Payload({
            container: buildContainer({
              color: COLORS.SUCCESS,
              header: result.startedImmediately ? '## Now Playing' : `## Queued #${result.position}`,
              sections: [`**${result.track.title}**`],
            }),
            actionRows: [],
          })
        );
        return;
      }
      const edited = await interaction.editReply(livePayload);
      setNowPlayingMessage(interaction.guildId, edited);
    } catch (error) {
      await interaction.editReply(
        v2Payload({
          container: buildContainer({
            color: COLORS.DANGER,
            header: '## Playback Failed',
            sections: [error.message],
          }),
          actionRows: [],
        })
      );
    }
    return;
  }

  const activePlatform = session.platform || 'youtube';
  try {
    const tracks = await searchTracks(newQuery, interaction.user.tag, 25, activePlatform);
    updateSearchSession(sessionId, { query: newQuery, tracks, page: 0, platform: activePlatform });
    await interaction.editReply(
      v2Payload({
        container: buildMusicSearchContainer(newQuery, tracks, 0, activePlatform),
        actionRows: buildMusicSearchComponents(sessionId, tracks, 0, activePlatform),
      })
    );
  } catch {
    updateSearchSession(sessionId, { query: newQuery, tracks: [], page: 0, platform: activePlatform });
    await interaction.editReply(
      v2Payload({
        container: buildMusicSearchContainer(newQuery, [], 0, activePlatform),
        actionRows: buildMusicSearchComponents(sessionId, [], 0, activePlatform),
      })
    );
  }
}

async function handleMusicAddSongButton(interaction) {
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
  const modal = new ModalBuilder()
    .setCustomId('music_add_modal')
    .setTitle('Add Song to Queue');
  const input = new TextInputBuilder()
    .setCustomId('query')
    .setLabel('Song title or URL')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(150)
    .setPlaceholder('e.g. RADWIMPS Yuzutsu or YouTube URL');
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  await interaction.showModal(modal);
}

async function handleMusicAddModal(interaction) {
  const query = String(interaction.fields.getTextInputValue('query') || '').trim();
  if (!query) {
    await interaction.reply({ content: 'Enter a song title or URL.', flags: EPHEMERAL });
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

  await interaction.deferReply({ flags: EPHEMERAL });

  if (isDirectUrl(query)) {
    try {
      const result = await enqueue(interaction.guild, voiceChannel, interaction.channel, query, interaction.user.tag);
      const queue = getQueue(interaction.guildId);
      const paused = queue?.player?.state?.status === 'paused';
      const livePayload = buildLiveNowPlayingPayload({
        queue,
        guild: interaction.guild,
        paused,
        addedTrack: result.startedImmediately ? null : result.track,
        addedPosition: result.position,
        addedCount: result.addedCount || 1,
        playlistName: result.playlistName || null,
      });
      if (queue?.persistentCardMessage || queue?.nowPlayingMessage) {
        await syncNowPlayingMessage(interaction.guildId, livePayload);
      } else {
        const sent = await interaction.channel?.send(livePayload).catch(() => null);
        if (sent) setNowPlayingMessage(interaction.guildId, sent);
      }
      await interaction.editReply({
        content: result.startedImmediately
          ? `Now playing **${result.track.title}**.`
          : `Queued \`#${result.position}\` — **${result.track.title}**.`,
      });
    } catch (error) {
      await interaction.editReply({ content: `Playback failed: ${error.message}` });
    }
    return;
  }

  try {
    const tracks = await searchTracks(query, interaction.user.tag, 25);
    const sessionId = createSearchSession({
      ownerId: interaction.user.id,
      guildId: interaction.guildId,
      query,
      tracks,
      ephemeralPicker: true,
    });
    await interaction.editReply(
      v2Payload({
        container: buildMusicSearchContainer(query, tracks, 0),
        actionRows: buildMusicSearchComponents(sessionId, tracks, 0),
        ephemeral: true,
      })
    );
  } catch (error) {
    await interaction.editReply({ content: `Search failed: ${error.message}` });
  }
}

async function handleMusicIdleStay(interaction) {
  if (!canControlMusic(interaction)) {
    await interaction.reply({
      content: 'Join the same voice channel as the bot to extend the session.',
      flags: EPHEMERAL,
    });
    return;
  }
  const res = extendIdleSession(interaction.guildId);
  if (!res.ok) {
    await interaction.reply({ content: res.error, flags: EPHEMERAL });
    return;
  }
  const queue = getQueue(interaction.guildId);
  if (queue) queue.idlePromptMessage = interaction.message;
  await interaction.update(buildIdleExtendedPayload(res.leaveTs));
}

async function handleMusicIdleLeave(interaction) {
  if (!canControlMusic(interaction)) {
    await interaction.reply({
      content: 'Join the same voice channel as the bot to disconnect it.',
      flags: EPHEMERAL,
    });
    return;
  }
  await interaction.deferUpdate().catch(() => {});
  stop(interaction.guildId, { purgeCard: true });
}

async function handleMusicControlButton(interaction) {
  if (!canControlMusic(interaction)) {
    await interaction.reply({
      content: 'Join the same voice channel as the bot to control playback.',
      flags: EPHEMERAL,
    });
    return;
  }

  const id = interaction.customId;
  if (id === 'music_pause') {
    const state = togglePause(interaction.guildId);
    const queue = getQueue(interaction.guildId);
    if (!state || !queue?.current) {
      await interaction.reply({ content: 'Nothing playing.', flags: EPHEMERAL });
      return;
    }
    setNowPlayingMessage(interaction.guildId, interaction.message);
    await interaction.update(
      buildLiveNowPlayingPayload({ queue, guild: interaction.guild, paused: state === 'paused' })
    );
    return;
  }
  if (id === 'music_skip') {
    setNowPlayingMessage(interaction.guildId, interaction.message);
    const skipped = skip(interaction.guildId);
    await interaction.reply({
      content: skipped ? `Skipped **${skipped.title}**.` : 'Nothing playing.',
      flags: EPHEMERAL,
    });
    return;
  }
  if (id === 'music_shuffle') {
    const count = shuffle(interaction.guildId);
    const queue = getQueue(interaction.guildId);
    if (count === null || !queue?.current) {
      await interaction.reply({ content: 'No active queue.', flags: EPHEMERAL });
      return;
    }
    setNowPlayingMessage(interaction.guildId, interaction.message);
    await interaction.update(
      buildLiveNowPlayingPayload({ queue, guild: interaction.guild, paused: queue.player?.state?.status === 'paused' })
    );
    await interaction.followUp({
      content: count === 0 ? 'Need at least 2 upcoming tracks.' : `Shuffled \`${count}\` track(s).`,
      flags: EPHEMERAL,
    }).catch(() => {});
    return;
  }
  if (id === 'music_stop') {
    setNowPlayingMessage(interaction.guildId, interaction.message);
    const stopped = stop(interaction.guildId);
    if (!stopped) {
      await interaction.reply({ content: 'Not in a voice channel.', flags: EPHEMERAL });
      return;
    }
    await interaction.update(buildPlaybackEndedPayload('Stopped and disconnected.')).catch(() => {});
  }
}

async function handleMusicModal(interaction) {
  const id = interaction.customId;
  if (id.startsWith('music_search_modal:')) {
    await handleMusicSearchModal(interaction).catch((error) => {
      console.error(`[modal:${id}]`, error.message);
      const payload = { content: 'Something went wrong processing that search.', flags: EPHEMERAL };
      if (interaction.deferred || interaction.replied) {
        interaction.followUp(payload).catch(() => {});
      } else {
        interaction.reply(payload).catch(() => {});
      }
    });
    return true;
  }
  if (id === 'music_add_modal') {
    await handleMusicAddModal(interaction).catch((error) => {
      console.error('[modal:music_add_modal]', error.message);
      const payload = { content: 'Something went wrong adding that song.', flags: EPHEMERAL };
      if (interaction.deferred || interaction.replied) {
        interaction.followUp(payload).catch(() => {});
      } else {
        interaction.reply(payload).catch(() => {});
      }
    });
    return true;
  }
  return false;
}

async function handleMusicButton(interaction) {
  const id = interaction.customId;

  if (id.startsWith('music_pick_cancel:')) {
    await handleMusicPickCancel(interaction);
    return true;
  }
  if (id.startsWith('lyrics_page:')) {
    const parts = id.split(':');
    const sessionId = parts[1];
    const pageStr = parts[parts.length - 1];
    const session = getLyricsSession(sessionId);
    if (!session) {
      await interaction.reply({ content: 'Lyrics session expired. Run `/music lyrics` again.', flags: EPHEMERAL });
    } else {
      session.page = Number.parseInt(pageStr, 10) || 0;
      await interaction.update(buildLyricsPayload(session));
    }
    return true;
  }
  if (id.startsWith('lyrics_rom:')) {
    const sessionId = id.slice('lyrics_rom:'.length);
    const session = getLyricsSession(sessionId);
    if (!session) {
      await interaction.reply({ content: 'Lyrics session expired. Run `/music lyrics` again.', flags: EPHEMERAL });
    } else if (session.viewMode === 'romanized') {
      session.viewMode = 'original';
      await interaction.update(buildLyricsPayload(session));
    } else {
      await interaction.deferUpdate();
      if (!session.romanizedPages[session.page]) {
        const romanized = await romanizeLyricsPage(session.pages[session.page]);
        if (!romanized) {
          await interaction.followUp({ content: 'Romanization failed right now. Try again shortly.', flags: EPHEMERAL });
          return true;
        }
        session.romanizedPages[session.page] = romanized;
      }
      session.viewMode = 'romanized';
      await interaction.editReply(buildLyricsPayload(session));
    }
    return true;
  }
  if (id.startsWith('lyrics_tr:')) {
    const sessionId = id.slice('lyrics_tr:'.length);
    const session = getLyricsSession(sessionId);
    if (!session) {
      await interaction.reply({ content: 'Lyrics session expired. Run `/music lyrics` again.', flags: EPHEMERAL });
    } else if (session.viewMode === 'translated') {
      session.viewMode = 'original';
      await interaction.update(buildLyricsPayload(session));
    } else {
      await interaction.deferUpdate();
      if (!session.translatedPages[session.page]) {
        const translated = await translateLyricsPage(session.pages[session.page]);
        if (!translated) {
          await interaction.followUp({ content: 'Translation failed right now. Try again shortly.', flags: EPHEMERAL });
          return true;
        }
        session.translatedPages[session.page] = translated;
      }
      session.viewMode = 'translated';
      await interaction.editReply(buildLyricsPayload(session));
    }
    return true;
  }
  if (id.startsWith('music_search_page:')) {
    await handleMusicSearchPage(interaction);
    return true;
  }
  if (id.startsWith('music_search_again:')) {
    await handleMusicSearchAgain(interaction);
    return true;
  }
  if (id.startsWith('music_idle_stay:')) {
    await handleMusicIdleStay(interaction);
    return true;
  }
  if (id.startsWith('music_idle_leave:')) {
    await handleMusicIdleLeave(interaction);
    return true;
  }
  if (id === 'music_add_song') {
    await handleMusicAddSongButton(interaction);
    return true;
  }
  if (id === 'music_replay_last') {
    const voiceChannel = interaction.member?.voice?.channel;
    const botVoiceId = interaction.guild?.members?.me?.voice?.channelId;
    if (!voiceChannel) {
      await interaction.reply({ content: 'Join a voice channel first.', flags: EPHEMERAL });
      return true;
    }
    if (botVoiceId && voiceChannel.id !== botVoiceId && !canControlMusic(interaction)) {
      await interaction.reply({ content: `Join <#${botVoiceId}> to replay the last track.`, flags: EPHEMERAL });
      return true;
    }
    await interaction.deferUpdate();
    const res = await replayCurrent(interaction.guild, voiceChannel, interaction.channel, interaction.user.tag);
    if (!res.ok) {
      await interaction.followUp({ content: res.error, flags: EPHEMERAL });
      return true;
    }
    const queue = getQueue(interaction.guildId);
    if (queue) {
      setNowPlayingMessage(interaction.guildId, interaction.message);
      const paused = queue.player?.state?.status === 'paused';
      await interaction.editReply(buildLiveNowPlayingPayload({ queue, guild: interaction.guild, paused })).catch(() => {});
    }
    return true;
  }
  if (id.startsWith('music_')) {
    await handleMusicControlButton(interaction);
    return true;
  }

  return false;
}

async function handleMusicSelect(interaction) {
  const id = interaction.customId;
  const value = interaction.values[0];

  if (id.startsWith('music_search_platform:')) {
    const sessionId = id.slice('music_search_platform:'.length);
    const session = getSearchSession(sessionId);
    if (!session) {
      await interaction.reply({ content: 'This search has expired. Run `/music play` again.', flags: EPHEMERAL });
      return true;
    }
    if (interaction.user.id !== session.ownerId) {
      await interaction.reply({ content: 'Only the requester can switch platforms.', flags: EPHEMERAL });
      return true;
    }
    const nextPlatform = value || 'youtube';
    await interaction.deferUpdate();
    try {
      const tracks = await searchTracks(session.query, interaction.user.tag, 25, nextPlatform);
      updateSearchSession(sessionId, { tracks, page: 0, platform: nextPlatform });
      await interaction.editReply(
        v2Payload({
          container: buildMusicSearchContainer(session.query, tracks, 0, nextPlatform),
          actionRows: buildMusicSearchComponents(sessionId, tracks, 0, nextPlatform),
        })
      );
    } catch {
      updateSearchSession(sessionId, { tracks: [], page: 0, platform: nextPlatform });
      await interaction.editReply(
        v2Payload({
          container: buildMusicSearchContainer(session.query, [], 0, nextPlatform),
          actionRows: buildMusicSearchComponents(sessionId, [], 0, nextPlatform),
        })
      );
    }
    return true;
  }

  if (id.startsWith('music_pick:')) {
    const sessionId = id.slice('music_pick:'.length);
    const session = getSearchSession(sessionId);
    if (!session) {
      await interaction.reply({
        content: 'This search has expired. Run `/music play` again.',
        flags: EPHEMERAL,
      });
      return true;
    }
    if (interaction.user.id !== session.ownerId) {
      await interaction.reply({
        content: 'Only the requester can pick a track from this search.',
        flags: EPHEMERAL,
      });
      return true;
    }
    const index = Number.parseInt(value, 10);
    const track = Number.isInteger(index) ? session.tracks[index] : null;
    if (!track) {
      await interaction.reply({ content: 'Invalid track selection.', flags: EPHEMERAL });
      return true;
    }
    const voiceChannel = interaction.member?.voice?.channel;
    if (!voiceChannel) {
      await interaction.reply({ content: 'Join a voice channel first.', flags: EPHEMERAL });
      return true;
    }

    const existingQueue = getQueue(interaction.guildId);
    const botVoiceId = interaction.guild.members.me?.voice?.channelId;
    if (existingQueue && botVoiceId && voiceChannel.id !== botVoiceId) {
      await interaction.reply({
        content: `Join the same voice channel as the bot (<#${botVoiceId}>) to queue music.`,
        flags: EPHEMERAL,
      });
      return true;
    }

    deleteSearchSession(sessionId);
    await interaction.deferUpdate();

    try {
      const result = await enqueueResolvedTrack(
        interaction.guild,
        voiceChannel,
        interaction.channel,
        track
      );
      const queue = getQueue(interaction.guildId);
      const paused = queue?.player?.state?.status === 'paused';
      const livePayload = buildLiveNowPlayingPayload({
        queue,
        guild: interaction.guild,
        paused,
        addedTrack: result.startedImmediately ? null : result.track,
        addedPosition: result.position,
        addedCount: result.addedCount || 1,
        playlistName: result.playlistName || null,
      });
      if (session.ephemeralPicker || queue?.persistentCardMessage) {
        if (queue?.persistentCardMessage || queue?.nowPlayingMessage) {
          await syncNowPlayingMessage(interaction.guildId, livePayload);
        } else {
          const sent = await interaction.channel?.send(livePayload).catch(() => null);
          if (sent) setNowPlayingMessage(interaction.guildId, sent);
        }
        await interaction.editReply(
          v2Payload({
            container: buildContainer({
              color: COLORS.SUCCESS,
              header: result.startedImmediately ? '## Now Playing' : `## Queued #${result.position}`,
              sections: [`**${result.track.title}**`],
            }),
            actionRows: [],
          })
        );
        return true;
      }
      const edited = await interaction.editReply(livePayload);
      setNowPlayingMessage(interaction.guildId, edited);
    } catch (error) {
      await interaction.editReply(
        v2Payload({
          container: buildContainer({
            color: COLORS.DANGER,
            header: '## Playback Failed',
            sections: [error.message],
          }),
          actionRows: [],
        })
      );
    }
    return true;
  }

  if (id === 'music_quick') {
    if (!canControlMusic(interaction)) {
      await interaction.reply({
        content: 'Join the same voice channel as the bot to control playback.',
        flags: EPHEMERAL,
      });
      return true;
    }
    const queue = getQueue(interaction.guildId);
    if (!queue || !queue.current) {
      await interaction.reply({ content: 'No active session.', flags: EPHEMERAL });
      return true;
    }
    if (value === 'show_lyrics') {
      await interaction.deferReply({ flags: EPHEMERAL });
      const result = await fetchLyrics(queue.current.title, queue.current.durationSec || 0, { trackUrl: queue.current.webpageUrl || null });
      if (!result) {
        await interaction.editReply({ content: `No lyrics found for **${queue.current.title}**.` });
        return true;
      }
      const session = createLyricsSession({ ownerId: interaction.user.id, ...result });
      await interaction.editReply(buildLyricsPayload(session));
      return true;
    }
    if (value === 'replay_current' || value === 'play_previous') {
      await interaction.deferUpdate();
      setNowPlayingMessage(interaction.guildId, interaction.message);
      const voiceChannel = interaction.member?.voice?.channel;
      const res = value === 'replay_current'
        ? await replayCurrent(interaction.guild, voiceChannel, interaction.channel, interaction.user.tag)
        : await playPrevious(interaction.guild, voiceChannel, interaction.channel, interaction.user.tag, 1);
      if (!res.ok) {
        await interaction.followUp({ content: res.error, flags: EPHEMERAL });
        return true;
      }
      const paused = queue.player?.state?.status === 'paused';
      await interaction.editReply(buildLiveNowPlayingPayload({ queue, guild: interaction.guild, paused })).catch(() => {});
      return true;
    }
    setNowPlayingMessage(interaction.guildId, interaction.message);
    if (value.startsWith('vol_')) {
      const vol = Number.parseInt(value.slice(4), 10);
      setVolume(interaction.guildId, vol);
    } else if (value.startsWith('loop_')) {
      const mode = value.slice(5);
      setLoop(interaction.guildId, mode);
    } else if (value === 'autoplay_toggle') {
      toggleAutoplay(interaction.guildId);
    }
    const paused = queue.player?.state?.status === 'paused';
    await interaction.update(
      buildLiveNowPlayingPayload({ queue, guild: interaction.guild, paused })
    );
    return true;
  }

  if (id === 'music_queue_manage') {
    if (!canControlMusic(interaction)) {
      await interaction.reply({
        content: 'Join the same voice channel as the bot to manage the queue.',
        flags: EPHEMERAL,
      });
      return true;
    }
    const queue = getQueue(interaction.guildId);
    if (!queue || !queue.current) {
      await interaction.reply({ content: 'No active session.', flags: EPHEMERAL });
      return true;
    }
    setNowPlayingMessage(interaction.guildId, interaction.message);
    const pos = Number.parseInt(value.split(':')[1], 10);
    if (value.startsWith('top:')) {
      moveTrackToTop(interaction.guildId, pos);
    } else if (value.startsWith('rm:')) {
      removeTrack(interaction.guildId, pos);
    }
    const paused = queue.player?.state?.status === 'paused';
    await interaction.update(
      buildLiveNowPlayingPayload({ queue, guild: interaction.guild, paused })
    );
    return true;
  }

  return false;
}

module.exports = {
  canControlMusic,
  handleMusicButton,
  handleMusicModal,
  handleMusicSelect,
};
