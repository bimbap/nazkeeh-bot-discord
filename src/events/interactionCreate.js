'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Events,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const {
  closeTicketRecord,
  createMarriage,
  createTicket,
  getOpenTicketByUser,
  getTicket,
  isSelfRole,
  recordGameResult,
  toggleGiveawayEntry,
  togglePollVote,
  toggleSuggestionVote,
} = require('../db/repository');
const { logModAction } = require('../features/auditLog');
const { buildRpsRow } = require('../commands/fun');
const {
  answerTrivia,
  answerTrueFalse,
  buildConnect4Payload,
  buildHangmanPayload,
  buildMinesweeperPayload,
  buildNumberGuessPayload,
  buildScramblePayload,
  buildTicTacToePayload,
  buildTriviaPayload,
  buildTrueFalsePayload,
  buildWyrPayload,
  createHangman,
  createMinesweeper,
  createNumberGuess,
  createScramble,
  createTicTacToe,
  createTrivia,
  createTrueFalse,
  createWyr,
  dropConnect4,
  forfeitConnect4,
  getHangman,
  getNumberGuess,
  getScramble,
  giveUpHangman,
  giveUpScramble,
  guessHangmanLetter,
  guessScrambleWord,
  playTicTacToe,
  revealMinesweeper,
  submitNumberGuess,
  voteWyr,
} = require('../features/games');
const { buildSuggestionButtons, buildSuggestionContainer } = require('../features/suggestions');
const { buildGiveawayContainer, buildGiveawayRow } = require('../features/giveaway');
const { buildPollButtons, buildPollContainer } = require('../features/poll');
const { buildBotContainer, buildBotMenu } = require('../commands/bot');
const { buildHelpPayload } = require('../commands/help');
const { getCachedGuildSettings } = require('../social/cache');
const {
  buildChannelsContainer,
  buildEmojisContainer,
  buildRolesContainer,
} = require('../commands/server');
const {
  buildUserLevelContainer,
  buildUserMediaContainer,
  buildUserPermissionsContainer,
  buildUserProfileContainer,
  buildUserRolesContainer,
  buildUserWarningsContainer,
} = require('../commands/user');
const { buildLeaderboardContainer, buildLeaderboardMenu } = require('../commands/level');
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
  removeTrack,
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
const { COLORS, EPHEMERAL, V2_FLAG, buildContainer, v2Payload } = require('../ui/v2');

async function handleVerifyRole(interaction) {
  const roleId = interaction.customId.slice('verify_role:'.length);
  const role = interaction.guild.roles.cache.get(roleId);
  if (!role || role.managed || role.id === interaction.guildId) {
    await interaction.reply({ content: 'Verification role is no longer available.', flags: EPHEMERAL });
    return;
  }
  const botMember = interaction.guild.members.me;
  if (botMember && role.position >= botMember.roles.highest.position) {
    await interaction.reply({ content: `Cannot assign ${role} (above bot role).`, flags: EPHEMERAL });
    return;
  }
  const member = await interaction.guild.members.fetch(interaction.user.id);
  if (member.roles.cache.has(role.id)) {
    await interaction.reply({ content: 'You are already verified.', flags: EPHEMERAL });
    return;
  }
  await member.roles.add(role, '1-click verification panel');
  await interaction.reply({ content: `Verified. Granted ${role}.`, flags: EPHEMERAL });
}

const pendingTicketOpens = new Set();

async function handleTicketOpen(interaction) {
  const botMember = interaction.guild.members.me;
  if (!botMember?.permissions?.has(PermissionFlagsBits.ManageChannels)) {
    await interaction.reply({
      content: 'Bot needs **Manage Channels** permission to create tickets.',
      flags: EPHEMERAL,
    });
    return;
  }

  const lockKey = `${interaction.guildId}:${interaction.user.id}`;
  if (pendingTicketOpens.has(lockKey)) {
    await interaction.reply({
      content: 'Creating your ticket, please wait...',
      flags: EPHEMERAL,
    });
    return;
  }

  pendingTicketOpens.add(lockKey);
  await interaction.deferReply({ flags: EPHEMERAL });

  try {
    const existing = await getOpenTicketByUser(interaction.guildId, interaction.user.id);
    if (existing) {
      const ch = interaction.guild.channels.cache.get(existing.channel_id);
      if (ch) {
        await interaction.editReply({ content: `You already have an open ticket: ${ch}.` });
        return;
      }
      await closeTicketRecord(existing.channel_id);
    }

    const settings = await getCachedGuildSettings(interaction.guildId).catch(() => null);
    const cleanName = interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'user';
    const overwrites = [
      { id: interaction.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      {
        id: interaction.user.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
      },
    ];
    if (interaction.client.user) {
      overwrites.push({
        id: interaction.client.user.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels],
      });
    }
    if (settings?.ticket_support_role_id && interaction.guild.roles.cache.has(settings.ticket_support_role_id)) {
      overwrites.push({
        id: settings.ticket_support_role_id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
      });
    }

    const channel = await interaction.guild.channels.create({
      name: `ticket-${cleanName}`,
      type: ChannelType.GuildText,
      parent: settings?.ticket_category_id || undefined,
      permissionOverwrites: overwrites,
    });

    await createTicket(channel.id, interaction.guildId, interaction.user.id);
    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## Ticket — ${interaction.user.username}`,
      sections: [
        `Opened by ${interaction.user}${settings?.ticket_support_role_id ? ` · <@&${settings.ticket_support_role_id}>` : ''}\nDescribe your request below.`,
      ],
    });
    const closeRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket_close').setLabel('Close Ticket').setStyle(ButtonStyle.Danger)
    );
    await channel.send(v2Payload({ container, actionRows: [closeRow] }));
    await interaction.editReply({ content: `Ticket created: ${channel}.` });
    void logModAction(interaction.guild, {
      action: 'Ticket Open',
      moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
      target: `${channel}`,
      color: COLORS.BRAND,
    });
  } catch (err) {
    await interaction.editReply({ content: `Failed to create ticket: ${err.message}` }).catch(() => {});
  } finally {
    pendingTicketOpens.delete(lockKey);
  }
}

async function handleTicketClose(interaction) {
  const ticket = await getTicket(interaction.channelId);
  if (!ticket) {
    await interaction.reply({ content: 'This channel is not tracked as a ticket.', flags: EPHEMERAL });
    return;
  }
  const canClose =
    interaction.user.id === ticket.owner_id ||
    Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels));
  if (!canClose) {
    await interaction.reply({ content: 'Only the ticket owner or staff can close this ticket.', flags: EPHEMERAL });
    return;
  }
  await closeTicketRecord(interaction.channelId);
  await interaction.reply({ content: 'Closing ticket in 3 seconds...' });
  void logModAction(interaction.guild, {
    action: 'Ticket Close',
    moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
    target: `#${interaction.channel.name}`,
    color: COLORS.NEUTRAL,
  });
  setTimeout(() => {
    interaction.channel.delete('Ticket closed').catch(() => {});
  }, 3000);
}

async function handleRpsButton(interaction) {
  const [, userMove, ownerId] = interaction.customId.split(':');
  if (interaction.user.id !== ownerId) {
    await interaction.reply({ content: 'Start your own game with `/fun rps`.', flags: EPHEMERAL });
    return;
  }
  const moves = ['rock', 'paper', 'scissors'];
  const botMove = moves[Math.floor(Math.random() * moves.length)];
  const beats = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
  let outcome = 'Draw';
  let color = COLORS.NEUTRAL;
  if (beats[userMove] === botMove) {
    outcome = 'You Win';
    color = COLORS.SUCCESS;
  } else if (userMove !== botMove) {
    outcome = 'Bot Wins';
    color = COLORS.DANGER;
  }
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const container = buildContainer({
    color,
    header: `## ${outcome}`,
    sections: [`**You** ${cap(userMove)} · **Bot** ${cap(botMove)}`],
  });
  await interaction.update(v2Payload({ container, actionRows: [buildRpsRow(ownerId, true)] }));
}

async function handleRoleToggle(interaction) {
  const roleId = interaction.customId.slice('role_toggle:'.length);
  const role = interaction.guild.roles.cache.get(roleId);

  if (!role || role.managed || role.id === interaction.guildId) {
    await interaction.reply({ content: 'This role is no longer available.', flags: EPHEMERAL });
    return;
  }

  const botMember = interaction.guild.members.me;
  if (botMember && role.position >= botMember.roles.highest.position) {
    await interaction.reply({
      content: `Cannot manage ${role} (above or equal to bot highest role).`,
      flags: EPHEMERAL,
    });
    return;
  }

  const member = await interaction.guild.members.fetch(interaction.user.id);
  if (member.roles.cache.has(role.id)) {
    await member.roles.remove(role, 'Self-assign role panel toggle');
    await interaction.reply({ content: `Removed role ${role}.`, flags: EPHEMERAL });
    return;
  }
  await member.roles.add(role, 'Self-assign role panel toggle');
  await interaction.reply({ content: `Added role ${role}.`, flags: EPHEMERAL });
}

async function handlePollVote(interaction) {
  const optionIndex = Number.parseInt(interaction.customId.slice('poll_vote:'.length), 10);
  if (!Number.isInteger(optionIndex) || optionIndex < 0) {
    await interaction.reply({ content: 'Invalid poll option.', flags: EPHEMERAL });
    return;
  }

  const updated = await togglePollVote(interaction.message.id, interaction.user.id, optionIndex);
  if (!updated) {
    await interaction.reply({ content: 'This poll is no longer available.', flags: EPHEMERAL });
    return;
  }

  await interaction.update({
    components: [buildPollContainer(updated), buildPollButtons(updated.options)],
    flags: V2_FLAG,
  });
}

async function handleGiveawayJoin(interaction) {
  const result = await toggleGiveawayEntry(interaction.message.id, interaction.user.id);
  if (!result) {
    await interaction.reply({ content: 'This giveaway has already ended.', flags: EPHEMERAL });
    return;
  }

  await interaction.message
    .edit({
      components: [buildGiveawayContainer(result.giveaway), buildGiveawayRow(false)],
      flags: V2_FLAG,
    })
    .catch(() => {});

  await interaction.reply({
    content: result.joined ? 'Entered giveaway.' : 'Left giveaway.',
    flags: EPHEMERAL,
  });
}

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
  } catch (error) {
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

async function handleMusicButton(interaction) {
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

async function handleSelectMenu(interaction) {
  const id = interaction.customId;
  const value = interaction.values[0];

  if (id === 'bot_inspect') {
    const view = value || 'about';
    const container = await buildBotContainer(interaction.client, interaction.guild, view);
    await interaction.update(
      v2Payload({
        container,
        actionRows: [buildBotMenu(view)],
      })
    );
    return;
  }

  if (id.startsWith('help_cat:') || id.startsWith('help_cmd:')) {
    const settings = await getCachedGuildSettings(interaction.guildId).catch(() => null);
    const prefix = settings?.command_prefix || 'n!';
    if (id.startsWith('help_cat:')) {
      const mode = id.slice('help_cat:'.length) === 'text' ? 'text' : 'slash';
      await interaction.update(
        buildHelpPayload(interaction.client, {
          mode,
          category: value || 'home',
          command: null,
          page: 0,
          memberPermissions: interaction.memberPermissions,
          prefix,
          ephemeral: false,
        })
      );
      return;
    }
    const category = id.slice('help_cmd:'.length) || 'home';
    await interaction.update(
      buildHelpPayload(interaction.client, {
        mode: 'slash',
        category,
        command: value || null,
        page: 0,
        memberPermissions: interaction.memberPermissions,
        prefix,
        ephemeral: false,
      })
    );
    return;
  }

  if (id === 'server_inspect') {
    const { guild } = interaction;
    let container;
    if (value === 'roles') container = buildRolesContainer(guild);
    else if (value === 'emojis') container = buildEmojisContainer(guild);
    else if (value === 'channels') container = buildChannelsContainer(guild);
    else {
      const iconUrl = guild.iconURL({ size: 1024 });
      container = buildContainer({
        color: COLORS.BRAND,
        header: `## ${guild.name} — Icon`,
        mediaUrl: iconUrl || undefined,
        sections: iconUrl ? [] : ['No server icon set.'],
      });
    }
    await interaction.reply(v2Payload({ container, ephemeral: true }));
    return;
  }

  if (id.startsWith('user_inspect:')) {
    const userId = id.slice('user_inspect:'.length);
    const target = await interaction.client.users.fetch(userId).catch(() => interaction.user);
    const viewerIsSelfOrMod =
      interaction.user.id === target.id ||
      Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers));
    let container;
    if (value === 'level') container = await buildUserLevelContainer(interaction.guildId, target);
    else if (value === 'roles') container = await buildUserRolesContainer(interaction.guild, target);
    else if (value === 'permissions') container = await buildUserPermissionsContainer(interaction.guild, target);
    else if (value === 'warnings') container = await buildUserWarningsContainer(interaction.guildId, target, viewerIsSelfOrMod);
    else if (value === 'media') container = await buildUserMediaContainer(interaction.client, target);
    else container = await buildUserProfileContainer(interaction.guild, target);
    await interaction.reply(v2Payload({ container, ephemeral: true }));
    return;
  }

  if (id.startsWith('music_search_platform:')) {
    const sessionId = id.slice('music_search_platform:'.length);
    const session = getSearchSession(sessionId);
    if (!session) {
      await interaction.reply({ content: 'This search has expired. Run `/music play` again.', flags: EPHEMERAL });
      return;
    }
    if (interaction.user.id !== session.ownerId) {
      await interaction.reply({ content: 'Only the requester can switch platforms.', flags: EPHEMERAL });
      return;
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
    return;
  }

  if (id.startsWith('music_pick:')) {
    const sessionId = id.slice('music_pick:'.length);
    const session = getSearchSession(sessionId);
    if (!session) {
      await interaction.reply({
        content: 'This search has expired. Run `/music play` again.',
        flags: EPHEMERAL,
      });
      return;
    }
    if (interaction.user.id !== session.ownerId) {
      await interaction.reply({
        content: 'Only the requester can pick a track from this search.',
        flags: EPHEMERAL,
      });
      return;
    }
    const index = Number.parseInt(value, 10);
    const track = Number.isInteger(index) ? session.tracks[index] : null;
    if (!track) {
      await interaction.reply({ content: 'Invalid track selection.', flags: EPHEMERAL });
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

  if (id === 'music_quick') {
    if (!canControlMusic(interaction)) {
      await interaction.reply({
        content: 'Join the same voice channel as the bot to control playback.',
        flags: EPHEMERAL,
      });
      return;
    }
    const queue = getQueue(interaction.guildId);
    if (!queue || !queue.current) {
      await interaction.reply({ content: 'No active session.', flags: EPHEMERAL });
      return;
    }
    if (value === 'show_lyrics') {
      await interaction.deferReply({ flags: EPHEMERAL });
      const result = await fetchLyrics(queue.current.title, queue.current.durationSec || 0);
      if (!result) {
        await interaction.editReply({ content: `No lyrics found for **${queue.current.title}**.` });
        return;
      }
      const session = createLyricsSession({ ownerId: interaction.user.id, ...result });
      await interaction.editReply(buildLyricsPayload(session));
      return;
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
    return;
  }

  if (id === 'music_queue_manage') {
    if (!canControlMusic(interaction)) {
      await interaction.reply({
        content: 'Join the same voice channel as the bot to manage the queue.',
        flags: EPHEMERAL,
      });
      return;
    }
    const queue = getQueue(interaction.guildId);
    if (!queue || !queue.current) {
      await interaction.reply({ content: 'No active session.', flags: EPHEMERAL });
      return;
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
    return;
  }

  if (id === 'self_role_pick') {
    const roleId = value;
    const allowed = await isSelfRole(interaction.guildId, roleId);
    const role = interaction.guild.roles.cache.get(roleId);
    if (!allowed || !role || role.managed || role.id === interaction.guildId) {
      await interaction.reply({ content: 'This role is not available.', flags: EPHEMERAL });
      return;
    }
    const botMember = interaction.guild.members.me;
    if (botMember && role.position >= botMember.roles.highest.position) {
      await interaction.reply({ content: `Cannot manage ${role} (above bot role).`, flags: EPHEMERAL });
      return;
    }
    const member = await interaction.guild.members.fetch(interaction.user.id);
    if (member.roles.cache.has(role.id)) {
      await member.roles.remove(role, 'Self-role dropdown toggle');
      await interaction.reply({ content: `Removed ${role}.`, flags: EPHEMERAL });
    } else {
      await member.roles.add(role, 'Self-role dropdown toggle');
      await interaction.reply({ content: `Added ${role}.`, flags: EPHEMERAL });
    }
    return;
  }

  if (id === 'lb_view') {
    if (value === 'self_rank') {
      const container = await buildUserLevelContainer(interaction.guildId, interaction.user);
      await interaction.reply(v2Payload({ container, ephemeral: true }));
      return;
    }
    const limit = Number.parseInt(value.slice(4), 10) || 10;
    const container = await buildLeaderboardContainer(interaction.guild, interaction.user.id, limit);
    await interaction.update(v2Payload({ container, actionRows: [buildLeaderboardMenu()] }));
  }
}

module.exports = {
  name: Events.InteractionCreate,

  async execute(interaction) {
    if (interaction.isAutocomplete()) {
      const command = interaction.client.commands.get(interaction.commandName);
      if (command && typeof command.autocomplete === 'function') {
        await command.autocomplete(interaction).catch(() => {});
      }
      return;
    }

    if (interaction.isStringSelectMenu()) {
      await handleSelectMenu(interaction).catch((error) => {
        console.error(`[select:${interaction.customId}]`, error.message);
        const payload = { content: 'Something went wrong processing that menu.', flags: EPHEMERAL };
        if (interaction.deferred || interaction.replied) {
          interaction.followUp(payload).catch(() => {});
        } else {
          interaction.reply(payload).catch(() => {});
        }
      });
      return;
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId.startsWith('music_search_modal:')) {
        await handleMusicSearchModal(interaction).catch((error) => {
          console.error(`[modal:${interaction.customId}]`, error.message);
          const payload = { content: 'Something went wrong processing that search.', flags: EPHEMERAL };
          if (interaction.deferred || interaction.replied) {
            interaction.followUp(payload).catch(() => {});
          } else {
            interaction.reply(payload).catch(() => {});
          }
        });
      } else if (interaction.customId === 'music_add_modal') {
        await handleMusicAddModal(interaction).catch((error) => {
          console.error('[modal:music_add_modal]', error.message);
          const payload = { content: 'Something went wrong adding that song.', flags: EPHEMERAL };
          if (interaction.deferred || interaction.replied) {
            interaction.followUp(payload).catch(() => {});
          } else {
            interaction.reply(payload).catch(() => {});
          }
        });
      } else if (interaction.customId.startsWith('hm_modal:')) {
        const gameId = interaction.customId.slice('hm_modal:'.length);
        const letter = interaction.fields.getTextInputValue('letter');
        const res = guessHangmanLetter(gameId, interaction.user.id, letter);
        if (res.error) {
          await interaction.reply({ content: res.error, flags: EPHEMERAL }).catch(() => {});
        } else {
          const streak = res.game.status !== 'playing'
            ? await recordGameResult(interaction.guildId, interaction.user.id, 'hangman', res.game.status === 'won').catch(() => null)
            : null;
          if (typeof interaction.isFromMessage === 'function' && interaction.isFromMessage()) {
            await interaction.update(buildHangmanPayload(res.game, streak)).catch(() => {});
          } else {
            await interaction.reply(buildHangmanPayload(res.game, streak)).catch(() => {});
          }
        }
      } else if (interaction.customId.startsWith('scr_modal:')) {
        const gameId = interaction.customId.slice('scr_modal:'.length);
        const word = interaction.fields.getTextInputValue('word');
        const res = guessScrambleWord(gameId, interaction.user.id, word);
        if (res.error) {
          await interaction.reply({ content: res.error, flags: EPHEMERAL }).catch(() => {});
        } else {
          const streak = res.game.status !== 'playing'
            ? await recordGameResult(interaction.guildId, interaction.user.id, 'scramble', res.game.status === 'won').catch(() => null)
            : null;
          if (typeof interaction.isFromMessage === 'function' && interaction.isFromMessage()) {
            await interaction.update(buildScramblePayload(res.game, streak)).catch(() => {});
          } else {
            await interaction.reply(buildScramblePayload(res.game, streak)).catch(() => {});
          }
        }
      } else if (interaction.customId.startsWith('ng_modal:')) {
        const gameId = interaction.customId.slice('ng_modal:'.length);
        const num = interaction.fields.getTextInputValue('number');
        const res = submitNumberGuess(gameId, interaction.user.id, num);
        if (res.error) {
          await interaction.reply({ content: res.error, flags: EPHEMERAL }).catch(() => {});
        } else {
          const streak = res.game.status !== 'playing'
            ? await recordGameResult(interaction.guildId, interaction.user.id, 'guess', res.game.status === 'won').catch(() => null)
            : null;
          if (typeof interaction.isFromMessage === 'function' && interaction.isFromMessage()) {
            await interaction.update(buildNumberGuessPayload(res.game, streak)).catch(() => {});
          } else {
            await interaction.reply(buildNumberGuessPayload(res.game, streak)).catch(() => {});
          }
        }
      }
      return;
    }

    if (interaction.isButton()) {
      const id = interaction.customId;
      try {
        if (id.startsWith('music_pick_cancel:')) await handleMusicPickCancel(interaction);
        else if (id.startsWith('lyrics_page:')) {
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
        } else if (id.startsWith('lyrics_rom:')) {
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
                return;
              }
              session.romanizedPages[session.page] = romanized;
            }
            session.viewMode = 'romanized';
            await interaction.editReply(buildLyricsPayload(session));
          }
        } else if (id.startsWith('lyrics_tr:')) {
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
                return;
              }
              session.translatedPages[session.page] = translated;
            }
            session.viewMode = 'translated';
            await interaction.editReply(buildLyricsPayload(session));
          }
        }
        else if (id.startsWith('music_search_page:')) await handleMusicSearchPage(interaction);
        else if (id.startsWith('music_search_again:')) await handleMusicSearchAgain(interaction);
        else if (id.startsWith('music_idle_stay:')) await handleMusicIdleStay(interaction);
        else if (id.startsWith('music_idle_leave:')) await handleMusicIdleLeave(interaction);
        else if (id === 'music_add_song') await handleMusicAddSongButton(interaction);
        else if (id.startsWith('music_')) await handleMusicButton(interaction);
        else if (id.startsWith('role_toggle:')) await handleRoleToggle(interaction);
        else if (id.startsWith('verify_role:')) await handleVerifyRole(interaction);
        else if (id === 'ticket_open') await handleTicketOpen(interaction);
        else if (id === 'ticket_close') await handleTicketClose(interaction);
        else if (id.startsWith('rps_play:')) await handleRpsButton(interaction);
        else if (id.startsWith('poll_vote:')) await handlePollVote(interaction);
        else if (id === 'giveaway_join') await handleGiveawayJoin(interaction);
        else if (id.startsWith('suggest_vote:')) {
          const [, sugIdStr, voteType] = id.split(':');
          const sugId = Number.parseInt(sugIdStr, 10);
          const updated = await toggleSuggestionVote(sugId, interaction.user.id, voteType);
          if (!updated) {
            await interaction.reply({ content: 'This suggestion is closed.', flags: EPHEMERAL });
          } else {
            await interaction.update({
              ...v2Payload({
                container: buildSuggestionContainer(updated),
                actionRows: [buildSuggestionButtons(updated.id, false)],
              }),
              allowedMentions: { parse: [] },
            });
          }
        } else if (id.startsWith('c4_col:')) {
          const [, gameId, colStr] = id.split(':');
          const res = dropConnect4(gameId, interaction.user.id, Number.parseInt(colStr, 10));
          if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
          else {
            let streak = null;
            if (res.game.winner === 1 || res.game.winner === 2) {
              const winId = res.game.winner === 1 ? res.game.p1Id : res.game.p2Id;
              const loseId = res.game.winner === 1 ? res.game.p2Id : res.game.p1Id;
              streak = await recordGameResult(interaction.guildId, winId, 'connect4', true).catch(() => null);
              void recordGameResult(interaction.guildId, loseId, 'connect4', false).catch(() => {});
            }
            await interaction.update(buildConnect4Payload(res.game, streak));
          }
        } else if (id.startsWith('c4_forfeit:')) {
          const gameId = id.slice('c4_forfeit:'.length);
          const res = forfeitConnect4(gameId, interaction.user.id);
          if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
          else {
            const winId = res.game.winner === 1 ? res.game.p1Id : res.game.p2Id;
            const loseId = res.game.winner === 1 ? res.game.p2Id : res.game.p1Id;
            const streak = await recordGameResult(interaction.guildId, winId, 'connect4', true).catch(() => null);
            void recordGameResult(interaction.guildId, loseId, 'connect4', false).catch(() => {});
            await interaction.update(buildConnect4Payload(res.game, streak));
          }
        } else if (id.startsWith('ms_cell:')) {
          const [, gameId, idxStr] = id.split(':');
          const res = revealMinesweeper(gameId, interaction.user.id, Number.parseInt(idxStr, 10));
          if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
          else {
            const streak = res.game.status !== 'playing'
              ? await recordGameResult(interaction.guildId, interaction.user.id, 'minesweeper', res.game.status === 'won').catch(() => null)
              : null;
            await interaction.update(buildMinesweeperPayload(res.game, streak));
          }
        } else if (id.startsWith('ttt_cell:')) {
          const [, gameId, idxStr] = id.split(':');
          const res = playTicTacToe(gameId, interaction.user.id, Number.parseInt(idxStr, 10));
          if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
          else {
            let streak = null;
            if (res.game.winner === 1 || res.game.winner === 2) {
              if (res.game.vsBot) {
                streak = await recordGameResult(interaction.guildId, res.game.p1Id, 'tictactoe', res.game.winner === 1).catch(() => null);
              } else {
                const winId = res.game.winner === 1 ? res.game.p1Id : res.game.p2Id;
                const loseId = res.game.winner === 1 ? res.game.p2Id : res.game.p1Id;
                streak = await recordGameResult(interaction.guildId, winId, 'tictactoe', true).catch(() => null);
                void recordGameResult(interaction.guildId, loseId, 'tictactoe', false).catch(() => {});
              }
            }
            await interaction.update(buildTicTacToePayload(res.game, streak));
          }
        } else if (id.startsWith('hm_guess:')) {
          const gameId = id.slice('hm_guess:'.length);
          const game = getHangman(gameId);
          if (!game) {
            await interaction.reply({ content: 'This Hangman game has expired.', flags: EPHEMERAL });
          } else if (game.ownerId !== interaction.user.id) {
            await interaction.reply({ content: 'Start your own game with `/game hangman`.', flags: EPHEMERAL });
          } else {
            const modal = new ModalBuilder()
              .setCustomId(`hm_modal:${gameId}`)
              .setTitle('Hangman — Guess a Letter');
            const input = new TextInputBuilder()
              .setCustomId('letter')
              .setLabel('Single letter (A-Z)')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMinLength(1)
              .setMaxLength(1);
            modal.addComponents(new ActionRowBuilder().addComponents(input));
            await interaction.showModal(modal);
          }
        } else if (id.startsWith('hm_giveup:')) {
          const gameId = id.slice('hm_giveup:'.length);
          const res = giveUpHangman(gameId, interaction.user.id);
          if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
          else {
            const streak = await recordGameResult(interaction.guildId, interaction.user.id, 'hangman', false).catch(() => null);
            await interaction.update(buildHangmanPayload(res.game, streak));
          }
        } else if (id.startsWith('scr_guess:')) {
          const gameId = id.slice('scr_guess:'.length);
          const game = getScramble(gameId);
          if (!game) {
            await interaction.reply({ content: 'This Word Scramble game has expired.', flags: EPHEMERAL });
          } else if (game.ownerId !== interaction.user.id) {
            await interaction.reply({ content: 'Start your own game with `/game scramble`.', flags: EPHEMERAL });
          } else {
            const modal = new ModalBuilder()
              .setCustomId(`scr_modal:${gameId}`)
              .setTitle('Word Scramble — Your Guess');
            const input = new TextInputBuilder()
              .setCustomId('word')
              .setLabel(`Unscramble (${game.word.length} letters)`)
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMinLength(2)
              .setMaxLength(20);
            modal.addComponents(new ActionRowBuilder().addComponents(input));
            await interaction.showModal(modal);
          }
        } else if (id.startsWith('scr_giveup:')) {
          const gameId = id.slice('scr_giveup:'.length);
          const res = giveUpScramble(gameId, interaction.user.id);
          if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
          else {
            const streak = await recordGameResult(interaction.guildId, interaction.user.id, 'scramble', false).catch(() => null);
            await interaction.update(buildScramblePayload(res.game, streak));
          }
        } else if (id.startsWith('triv_ans:')) {
          const [, gameId, choiceStr] = id.split(':');
          const res = answerTrivia(gameId, interaction.user.id, Number.parseInt(choiceStr, 10));
          if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
          else {
            const won = res.game.picked === res.game.ans;
            const streak = await recordGameResult(interaction.guildId, interaction.user.id, 'trivia', won).catch(() => null);
            await interaction.update(buildTriviaPayload(res.game, streak));
          }
        } else if (id.startsWith('tf_ans:')) {
          const [, gameId, choiceStr] = id.split(':');
          const res = answerTrueFalse(gameId, interaction.user.id, choiceStr === '1');
          if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
          else {
            const won = res.game.picked === res.game.answer;
            const streak = await recordGameResult(interaction.guildId, interaction.user.id, 'tf', won).catch(() => null);
            await interaction.update(buildTrueFalsePayload(res.game, streak));
          }
        } else if (id.startsWith('game_next:')) {
          const [, type, arg = 'all'] = id.split(':');
          const hk = interaction.channelId || interaction.guildId;
          if (type === 'trivia') await interaction.reply(buildTriviaPayload(createTrivia(interaction.user.id, arg, hk)));
          else if (type === 'tf') await interaction.reply(buildTrueFalsePayload(createTrueFalse(interaction.user.id, hk)));
          else if (type === 'hangman') await interaction.reply(buildHangmanPayload(createHangman(interaction.user.id, hk)));
          else if (type === 'scramble') await interaction.reply(buildScramblePayload(createScramble(interaction.user.id, hk)));
          else if (type === 'guess') await interaction.reply(buildNumberGuessPayload(createNumberGuess(interaction.user.id)));
          else if (type === 'wyr') await interaction.reply(buildWyrPayload(createWyr(hk)));
          else if (type === 'ttt') await interaction.reply(buildTicTacToePayload(createTicTacToe(interaction.user.id, null)));
          else if (type === 'ms') await interaction.reply(buildMinesweeperPayload(createMinesweeper(interaction.user.id, Number.parseInt(arg, 10) || 4)));
        } else if (id.startsWith('ng_guess:')) {
          const gameId = id.slice('ng_guess:'.length);
          const game = getNumberGuess(gameId);
          if (!game) {
            await interaction.reply({ content: 'This Number Guessing game has expired.', flags: EPHEMERAL });
          } else if (game.ownerId !== interaction.user.id) {
            await interaction.reply({ content: 'Start your own game with `/game guess`.', flags: EPHEMERAL });
          } else {
            const modal = new ModalBuilder()
              .setCustomId(`ng_modal:${gameId}`)
              .setTitle(`Guess (${game.min}–${game.max})`);
            const input = new TextInputBuilder()
              .setCustomId('number')
              .setLabel('Enter a number (1-100)')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
              .setMinLength(1)
              .setMaxLength(3);
            modal.addComponents(new ActionRowBuilder().addComponents(input));
            await interaction.showModal(modal);
          }
        } else if (id.startsWith('wyr_vote:')) {
          const [, gameId, choiceStr] = id.split(':');
          const res = voteWyr(gameId, interaction.user.id, Number.parseInt(choiceStr, 10));
          if (res.error) await interaction.reply({ content: res.error, flags: EPHEMERAL });
          else await interaction.update(buildWyrPayload(res.game));
        } else if (id.startsWith('report_ack:') || id.startsWith('report_dismiss:')) {
          const isStaff =
            interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) ||
            interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
          if (!isStaff) {
            await interaction.reply({ content: 'Only staff can update reports.', flags: EPHEMERAL });
          } else {
            const isAck = id.startsWith('report_ack:');
            const targetId = id.split(':')[1] || 'unknown';
            const statusLabel = isAck ? 'Acknowledged' : 'Dismissed';
            const container = buildContainer({
              color: isAck ? COLORS.SUCCESS : COLORS.NEUTRAL,
              header: `## Member Report · ${statusLabel}`,
              sections: [
                `**Reported:** <@${targetId}> (\`${targetId}\`)\n**Handled by:** ${interaction.user} (\`${interaction.user.id}\`)`,
              ],
              footer: `Status: ${statusLabel}`,
            });
            await interaction.update({
              ...v2Payload({ container, actionRows: [] }),
              allowedMentions: { parse: [] },
            });
          }
        } else if (id.startsWith('marry_accept:') || id.startsWith('marry_decline:')) {
          const isAccept = id.startsWith('marry_accept:');
          const [, proposerId, targetId] = id.split(':');
          if (interaction.user.id !== targetId) {
            await interaction.reply({ content: 'Only the proposed member can respond.', flags: EPHEMERAL });
          } else if (!isAccept) {
            const container = buildContainer({
              color: COLORS.NEUTRAL,
              header: '## Proposal Declined',
              sections: [`<@${targetId}> declined <@${proposerId}>'s proposal.`],
            });
            await interaction.update({
              ...v2Payload({ container, actionRows: [] }),
              allowedMentions: { parse: [] },
            });
          } else {
            const res = await createMarriage(interaction.guildId, proposerId, targetId);
            if (!res.ok) {
              await interaction.reply({ content: res.error, flags: EPHEMERAL });
            } else {
              const container = buildContainer({
                color: COLORS.SUCCESS,
                header: '## Just Married',
                sections: [`Congratulations <@${proposerId}> & <@${targetId}>.`],
              });
              await interaction.update({
                ...v2Payload({ container, actionRows: [] }),
                allowedMentions: { parse: [] },
              });
            }
          }
        } else if (id.startsWith('help_mode:') || id.startsWith('help_page:')) {
          const settings = await getCachedGuildSettings(interaction.guildId).catch(() => null);
          const prefix = settings?.command_prefix || 'n!';
          const parts = id.split(':');
          const mode = parts[1] === 'text' ? 'text' : 'slash';
          const category = parts[2] || 'home';
          const command = parts[3] && parts[3] !== 'none' ? parts[3] : null;
          const page = id.startsWith('help_page:') ? Number.parseInt(parts[4], 10) || 0 : 0;
          await interaction.update(
            buildHelpPayload(interaction.client, {
              mode,
              category,
              command,
              page,
              memberPermissions: interaction.memberPermissions,
              prefix,
              ephemeral: false,
            })
          );
        }
      } catch (error) {
        console.error(`[button:${id}]`, error.message);
        const payload = { content: 'Something went wrong with that button.', flags: EPHEMERAL };
        if (interaction.deferred || interaction.replied) {
          await interaction.followUp(payload).catch(() => {});
        } else {
          await interaction.reply(payload).catch(() => {});
        }
      }
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    if (!interaction.inGuild()) {
      await interaction
        .reply({ content: 'This command can only be used inside a server.', flags: EPHEMERAL })
        .catch(() => {});
      return;
    }

    const command = interaction.client.commands.get(interaction.commandName);
    if (!command) {
      await interaction.reply({ content: 'Unknown command.', flags: EPHEMERAL }).catch(() => {});
      return;
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(`[cmd:${interaction.commandName}]`, error);
      const payload = { content: 'Something went wrong while running that command.', flags: EPHEMERAL };
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(payload).catch(() => {});
      } else {
        await interaction.reply(payload).catch(() => {});
      }
    }
  },
};
