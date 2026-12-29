'use strict';

const { buildLiveNowPlayingPayload } = require('./musicUi');
const { markInternalBotDelete } = require('./auditLog');
const {
  enqueue,
  getQueue,
  resolvePersistentCard,
  syncNowPlayingMessage,
} = require('../music/manager');

function sendTempNotice(channel, content, ttlMs = 5_000) {
  if (!channel || typeof channel.send !== 'function') return;
  channel
    .send({ content, allowedMentions: { parse: [] } })
    .then((msg) => {
      const timer = setTimeout(() => {
        markInternalBotDelete(msg.id);
        msg.delete().catch(() => {});
      }, ttlMs);
      timer.unref?.();
    })
    .catch(() => {});
}

async function handleMusicRequestMessage(message, settings) {
  if (!settings?.music_channel_id || message.channel.id !== settings.music_channel_id) {
    return false;
  }

  message.delete().catch(() => {});

  const query = String(message.content || '').trim();
  if (!query) return true;

  const voiceChannel = message.member?.voice?.channel;
  if (!voiceChannel) {
    sendTempNotice(message.channel, `<@${message.author.id}> Join a voice channel first.`);
    return true;
  }

  const existingQueue = getQueue(message.guild.id);
  const botVoiceId = message.guild.members.me?.voice?.channelId;
  if (existingQueue && botVoiceId && voiceChannel.id !== botVoiceId) {
    sendTempNotice(
      message.channel,
      `<@${message.author.id}> Join the same voice channel as the bot (<#${botVoiceId}>) to queue music.`
    );
    return true;
  }

  try {
    const result = await enqueue(
      message.guild,
      voiceChannel,
      message.channel,
      query,
      message.author.tag
    );
    const queue = getQueue(message.guild.id);
    if (queue && !queue.persistentCardMessage) {
      const cardMsg = await resolvePersistentCard(message.guild, settings);
      if (cardMsg) {
        queue.persistentCardMessage = cardMsg;
        queue.nowPlayingMessage = cardMsg;
      }
    }
    const paused = queue?.player?.state?.status === 'paused';
    const payload = buildLiveNowPlayingPayload({
      queue,
      guild: message.guild,
      paused,
      addedTrack: result.startedImmediately ? null : result.track,
      addedPosition: result.position,
      addedCount: result.addedCount || 1,
      playlistName: result.playlistName || null,
    });
    await syncNowPlayingMessage(message.guild.id, payload);
  } catch (error) {
    sendTempNotice(message.channel, `Playback failed: ${error.message}`);
  }

  return true;
}

module.exports = {
  handleMusicRequestMessage,
  sendTempNotice,
};
