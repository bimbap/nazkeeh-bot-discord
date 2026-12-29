'use strict';

const { PermissionFlagsBits } = require('discord.js');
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
const {
  TTS_VOICES,
  getTtsSession,
  resetTtsToAutoVc,
  setTtsTempChannel,
  speakInVoice,
  stopTtsSession,
  unbindTtsTempChannel,
} = require('../features/tts');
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
const { V2_FLAG, v2Payload } = require('../ui/v2');

async function handleMusicPrefixCommand({ message, guild, channel, author, command, args, rawArgs, prefix, canControlMusic }) {
  if (command === 'join' || command === 'connect') {
    const mentioned = message.mentions.channels.first();
    const byId = args[0] ? guild.channels.cache.get(args[0].replace(/[<#>]/g, '')) : null;
    const candidate = mentioned?.isVoiceBased?.()
      ? mentioned
      : byId?.isVoiceBased?.()
        ? byId
        : message.member?.voice?.channel;
    if (!candidate) {
      await message.reply('Join a voice channel first.').catch(() => {});
      return true;
    }
    const res = await joinVoice(guild, candidate, channel);
    if (!res.ok) {
      await message.reply(res.error).catch(() => {});
      return true;
    }
    await message.reply(
      res.alreadyConnected
        ? `Already connected to ${candidate}.`
        : `Joined ${candidate}. Auto-TTS is ready in VC chat, or use \`${prefix}play\`.`
    ).catch(() => {});
    return true;
  }

  if (command === 'leave' || command === 'dc' || command === 'disconnect') {
    const botVoiceId = guild.members.me?.voice?.channelId;
    const userVoiceId = message.member?.voice?.channelId;
    const canMove = Boolean(message.member?.permissions?.has(PermissionFlagsBits.MoveMembers));
    if (botVoiceId && userVoiceId !== botVoiceId && !canMove) {
      await message.reply(`Join <#${botVoiceId}> to disconnect the bot.`).catch(() => {});
      return true;
    }
    const left = leaveVoice(guild.id);
    await message.reply(left ? 'Disconnected from voice.' : 'Not in a voice channel.').catch(() => {});
    return true;
  }

  if (command === 'play' || command === 'p' || command === 'search') {
    if (!rawArgs) {
      await message.reply(`Isi judul atau URL lagu dulu, contoh: \`${prefix}play RADWIMPS Yuzutsu\``).catch(() => {});
      return true;
    }
    const voiceChannel = message.member?.voice?.channel;
    if (!voiceChannel) {
      await message.reply('Join a voice channel first.').catch(() => {});
      return true;
    }
    const existingQueue = getQueue(guild.id);
    const botVoiceId = guild.members.me?.voice?.channelId;
    if (existingQueue && botVoiceId && voiceChannel.id !== botVoiceId) {
      await message.reply(`Join the same voice channel as the bot (<#${botVoiceId}>) to queue music.`).catch(() => {});
      return true;
    }
    try {
      if (command !== 'search' && isDirectUrl(rawArgs)) {
        const result = await enqueue(guild, voiceChannel, channel, rawArgs, author.tag);
        const queue = getQueue(guild.id);
        const paused = queue?.player?.state?.status === 'paused';
        const payload = buildLiveNowPlayingPayload({
          queue,
          guild,
          paused,
          addedTrack: result.startedImmediately ? null : result.track,
          addedPosition: result.position,
          addedCount: result.addedCount || 1,
          playlistName: result.playlistName || null,
        });
        if (queue?.persistentCardMessage) {
          await syncNowPlayingMessage(guild.id, payload);
          await message.reply({
            content: (result.addedCount || 1) > 1
              ? `Queued \`${result.addedCount}\` track(s) from **${result.playlistName || 'Playlist'}** in <#${queue.persistentCardMessage.channelId}>.`
              : result.startedImmediately
                ? `Now playing **${result.track.title}** in <#${queue.persistentCardMessage.channelId}>.`
                : `Queued \`#${result.position}\` — **${result.track.title}** in <#${queue.persistentCardMessage.channelId}>.`,
            allowedMentions: { repliedUser: false },
          }).catch(() => {});
          return true;
        }
        const sent = await message.reply({
          ...payload,
          allowedMentions: { repliedUser: false },
        }).catch(() => null);
        if (sent) setNowPlayingMessage(guild.id, sent);
        return true;
      }

      await channel.sendTyping().catch(() => {});
      const tracks = await searchTracks(rawArgs, author.tag, 25);
      const sessionId = createSearchSession({
        ownerId: author.id,
        guildId: guild.id,
        query: rawArgs,
        tracks,
      });
      await message.reply({
        ...v2Payload({
          container: buildMusicSearchContainer(rawArgs, tracks, 0),
          actionRows: buildMusicSearchComponents(sessionId, tracks, 0),
        }),
        allowedMentions: { repliedUser: false },
      }).catch(() => {});
    } catch (error) {
      await message.reply(`Unable to play track: ${error.message}`).catch(() => {});
    }
    return true;
  }

  if (['pause', 'skip', 's', 'stop', 'shuffle', 'vol', 'volume', 'loop', 'autoplay', 'ap', 'move', 'top', 'remove', 'rm', 'replay', 'restart', 'again', 'prev', 'previous', 'back'].includes(command)) {
    if (!canControlMusic(message)) {
      await message.reply('Join the same voice channel as the bot to control playback.').catch(() => {});
      return true;
    }
    if (command === 'replay' || command === 'restart' || command === 'again') {
      const res = await replayCurrent(guild, message.member?.voice?.channel, channel, author.tag);
      await message.reply(
        res.ok
          ? (res.mode === 'current' ? `Replaying **${res.track.title}** from \`0:00\`.` : `Replaying last track: **${res.track.title}**.`)
          : res.error
      ).catch(() => {});
      return true;
    }
    if (command === 'prev' || command === 'previous' || command === 'back') {
      const idx = Math.max(1, Number.parseInt(args[0], 10) || 1);
      const res = await playPrevious(guild, message.member?.voice?.channel, channel, author.tag, idx);
      await message.reply(
        res.ok ? `Playing previous track (\`#${idx}\`): **${res.track.title}**.` : res.error
      ).catch(() => {});
      return true;
    }
    if (command === 'pause') {
      const state = togglePause(guild.id);
      await message.reply(state === 'paused' ? 'Paused.' : state === 'resumed' ? 'Resumed.' : 'Nothing playing.').catch(() => {});
      return true;
    }
    if (command === 'skip' || command === 's') {
      const skipped = skip(guild.id);
      await message.reply(skipped ? `Skipped **${skipped.title}**.` : 'Nothing playing.').catch(() => {});
      return true;
    }
    if (command === 'stop') {
      const stopped = leaveVoice(guild.id);
      await message.reply(stopped ? 'Stopped and disconnected.' : 'Not in a voice channel.').catch(() => {});
      return true;
    }
    if (command === 'shuffle') {
      const count = shuffle(guild.id);
      await message.reply(count === null ? 'No active queue.' : count === 0 ? 'Need at least 2 upcoming tracks.' : `Shuffled \`${count}\` track(s).`).catch(() => {});
      return true;
    }
    if (command === 'vol' || command === 'volume') {
      const queue = getQueue(guild.id);
      if (!queue) {
        await message.reply('No active session.').catch(() => {});
        return true;
      }
      const vol = Number.parseInt(args[0], 10);
      if (!Number.isFinite(vol)) {
        await message.reply(`Volume: \`${queue.volume ?? 50}%\``).catch(() => {});
        return true;
      }
      const updated = setVolume(guild.id, Math.max(1, Math.min(150, vol)));
      await message.reply(`Volume set to \`${updated}%\`.`).catch(() => {});
      return true;
    }
    if (command === 'loop') {
      const mode = (args[0] || '').toLowerCase();
      if (!['off', 'track', 'queue'].includes(mode)) {
        await message.reply(`Usage: \`${prefix}loop <off|track|queue>\``).catch(() => {});
        return true;
      }
      const updated = setLoop(guild.id, mode);
      await message.reply(updated ? `Loop: \`${updated.toUpperCase()}\`` : 'No active session.').catch(() => {});
      return true;
    }
    if (command === 'autoplay' || command === 'ap') {
      const arg = (args[0] || '').toLowerCase();
      const explicit = arg === 'on' ? true : arg === 'off' ? false : null;
      const next = toggleAutoplay(guild.id, explicit);
      await message.reply(next === null ? 'No active session.' : `Autoplay: \`${next ? 'ON' : 'OFF'}\``).catch(() => {});
      return true;
    }
    if (command === 'move' || command === 'top') {
      const pos = Number.parseInt(args[0], 10);
      if (!Number.isFinite(pos) || pos < 2) {
        await message.reply(`Usage: \`${prefix}move <position>=2>\``).catch(() => {});
        return true;
      }
      const moved = moveTrackToTop(guild.id, pos);
      await message.reply(moved ? `Moved **${moved.title}** to \`#1\`.` : `Invalid position \`#${pos}\`.`).catch(() => {});
      return true;
    }
    if (command === 'remove' || command === 'rm') {
      const pos = Number.parseInt(args[0], 10);
      if (!Number.isFinite(pos) || pos < 1) {
        await message.reply(`Usage: \`${prefix}remove <position>=1>\``).catch(() => {});
        return true;
      }
      const removed = removeTrack(guild.id, pos);
      await message.reply(removed ? `Removed **${removed.title}** (\`#${pos}\`).` : `Invalid position \`#${pos}\`.`).catch(() => {});
      return true;
    }
  }

  if (command === 'tts' || command === 'speak') {
    const first = (args[0] || '').toLowerCase();
    if (!rawArgs) {
      await message.reply(`Usage: \`${prefix}tts <text>\`, \`${prefix}tts join\`, \`${prefix}tts channel [#ch|auto]\`, \`${prefix}tts unbind\`, or \`${prefix}tts stop\``).catch(() => {});
      return true;
    }
    const isStaffTts = Boolean(
      message.member?.permissions?.has(PermissionFlagsBits.ManageGuild) ||
      message.member?.permissions?.has(PermissionFlagsBits.ModerateMembers)
    );
    const botVcId = guild.members.me?.voice?.channelId || null;
    const callerVcId = message.member?.voice?.channelId || null;
    if (botVcId && callerVcId !== botVcId && !isStaffTts) {
      await message.reply(`Join <#${botVcId}> or have staff permissions to control TTS.`).catch(() => {});
      return true;
    }
    if (first === 'join') {
      const targetVc = message.member?.voice?.channel;
      if (!targetVc) {
        await message.reply('Join a voice channel first.').catch(() => {});
        return true;
      }
      const res = await joinVoice(guild, targetVc, channel);
      if (!res.ok) {
        await message.reply(res.error).catch(() => {});
        return true;
      }
      await message.reply(
        res.alreadyConnected
          ? `Already connected to ${targetVc}. Type in VC chat for auto-TTS.`
          : `Joined ${targetVc}. Type in VC chat for auto-TTS, or use \`${prefix}tts channel #ch\` to move it.`
      ).catch(() => {});
      return true;
    }
    if (first === 'stop') {
      const stopped = stopTtsSession(guild.id);
      await message.reply(stopped ? 'TTS stopped and temporary channel unbound.' : 'No active TTS session.').catch(() => {});
      return true;
    }
    if (first === 'unbind') {
      const removed = unbindTtsTempChannel(guild.id);
      await message.reply(removed ? 'Temporary/auto-VC TTS unbound for this session.' : 'No TTS channel is currently bound.').catch(() => {});
      return true;
    }
    if (first === 'channel') {
      const subArg = (args[1] || '').toLowerCase();
      if (subArg === 'vc' || subArg === 'auto') {
        resetTtsToAutoVc(guild.id);
        await message.reply('TTS switched back to auto-follow the active Voice Channel text chat.').catch(() => {});
        return true;
      }
      const target =
        message.mentions.channels.first() ||
        (args[1] && guild.channels.cache.get(args[1].replace(/[<#>]/g, ''))) ||
        channel;
      setTtsTempChannel(guild.id, target.id);
      const session = getTtsSession(guild.id);
      await message.reply(`TTS moved directly to ${target} (**${TTS_VOICES[session.voiceKey].label}**). No unbind needed; auto-clears on leave.`).catch(() => {});
      return true;
    }
    const voiceChannel = message.member?.voice?.channel;
    if (!voiceChannel) {
      await message.reply('Join a voice channel first.').catch(() => {});
      return true;
    }
    const res = await speakInVoice({ guild, voiceChannel, text: rawArgs, sourceMessage: message });
    if (!res.ok) {
      await message.reply(res.error).catch(() => {});
      return true;
    }
    if (res.deferred) {
      await message.reply({
        content: 'Queued for TTS — will be spoken automatically after music finishes.',
        allowedMentions: { parse: [], repliedUser: false },
      }).catch(() => {});
      return true;
    }
    return true;
  }

  if (command === 'lyrics' || command === 'ly') {
    const queue = getQueue(guild.id);
    const searchTitle = rawArgs || queue?.current?.title;
    if (!searchTitle) {
      await message.reply(`Nothing is playing. Usage: \`${prefix}lyrics <song title>\``).catch(() => {});
      return true;
    }
    await channel.sendTyping().catch(() => {});
    const result = await fetchLyrics(
      searchTitle,
      rawArgs ? 0 : (queue?.current?.durationSec || 0),
      { trackUrl: rawArgs ? null : (queue?.current?.webpageUrl || null) }
    );
    if (!result) {
      await message.reply(`No lyrics found for **${searchTitle}**.`).catch(() => {});
      return true;
    }
    const session = createLyricsSession({ ownerId: author.id, ...result });
    await message.reply({
      ...buildLyricsPayload(session),
      ephemeral: undefined,
      flags: V2_FLAG,
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'queue' || command === 'q' || command === 'np') {
    const queue = getQueue(guild.id);
    if (!queue || (!queue.current && queue.tracks.length === 0)) {
      await message.reply('Queue is empty.').catch(() => {});
      return true;
    }
    if (command === 'np') {
      const track = queue.current;
      if (!track) {
        await message.reply('Nothing is playing right now.').catch(() => {});
        return true;
      }
      const payload = buildLiveNowPlayingPayload({ queue, guild, track });
      if (queue.persistentCardMessage) {
        await syncNowPlayingMessage(guild.id, payload);
        await message.reply({
          content: `Updated player in <#${queue.persistentCardMessage.channelId}>.`,
          allowedMentions: { repliedUser: false },
        }).catch(() => {});
        return true;
      }
      const sent = await message.reply({
        ...payload,
        allowedMentions: { repliedUser: false },
      }).catch(() => null);
      if (sent) setNowPlayingMessage(guild.id, sent);
      return true;
    }
    const paused = queue.player?.state?.status === 'paused';
    const payload = buildLiveNowPlayingPayload({ queue, guild, paused });
    if (queue.persistentCardMessage) {
      await syncNowPlayingMessage(guild.id, payload);
      await message.reply({
        content: `Updated player in <#${queue.persistentCardMessage.channelId}>.`,
        allowedMentions: { repliedUser: false },
      }).catch(() => {});
      return true;
    }
    const sent = await message.reply({
      ...payload,
      allowedMentions: { repliedUser: false },
    }).catch(() => null);
    if (sent) setNowPlayingMessage(guild.id, sent);
    return true;
  }

  return false;
}

module.exports = {
  handleMusicPrefixCommand,
};
