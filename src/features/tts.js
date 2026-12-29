'use strict';

const fs = require('node:fs');
const { spawn } = require('node:child_process');
const {
  AudioPlayerStatus,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
} = require('@discordjs/voice');
const ffmpegPath = require('ffmpeg-static');

const DEFAULT_VOICE_KEY = 'id-male';
const MAX_TTS_CHARS = 200;
const MAX_TTS_QUEUE = 15;
const TTS_IDLE_MS = 5 * 60_000;
const TTS_EMPTY_VC_MS = 60_000;
const TTS_FFMPEG_TIMEOUT_MS = 30_000;

const TTS_VOICES = {
  'id-male': { label: 'Indonesian · Male', tiktok: 'id_001', gtts: 'id', maleShift: true },
  'id-female': { label: 'Indonesian · Female', tiktok: 'id_001', gtts: 'id', maleShift: false },
  'en-male': { label: 'English · Male', tiktok: 'en_us_006', gtts: 'en', maleShift: false },
  'en-female': { label: 'English · Female', tiktok: 'en_us_001', gtts: 'en', maleShift: false },
  'ja-male': { label: 'Japanese · Male', tiktok: 'jp_006', gtts: 'ja', maleShift: false },
  'ja-female': { label: 'Japanese · Female', tiktok: 'jp_001', gtts: 'ja', maleShift: false },
  'ko-male': { label: 'Korean · Male', tiktok: 'kr_002', gtts: 'ko', maleShift: false },
  'ko-female': { label: 'Korean · Female', tiktok: 'kr_003', gtts: 'ko', maleShift: false },
};

const TTS_VOICE_CHOICES = Object.entries(TTS_VOICES).map(([value, info]) => ({
  name: info.label,
  value,
}));

// Temporary in-memory state per guild (never persisted, max 1 bound channel per guild)
const sessions = new Map();

function sanitizeTtsText(raw) {
  let text = String(raw || '');
  text = text.replace(/<a?:[a-zA-Z0-9_]+:\d+>/g, ' ');
  text = text.replace(/https?:\/\/\S+/gi, 'link');
  text = text.replace(/<@!?\d+>/g, ' ');
  text = text.replace(/<@&\d+>/g, ' ');
  text = text.replace(/<#\d+>/g, 'channel');
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > MAX_TTS_CHARS) {
    text = text.slice(0, MAX_TTS_CHARS).trim();
  }
  return text;
}

function resolveFfmpegBinary() {
  if (ffmpegPath && fs.existsSync(ffmpegPath)) return ffmpegPath;
  return 'ffmpeg';
}

function ensureSessionState(guildId) {
  let state = sessions.get(guildId);
  if (!state) {
    state = {
      guildId,
      voiceChannelId: null,
      boundChannelId: null,
      autoVcDisabled: false,
      sharedWithMusic: false,
      onDrainComplete: null,
      voiceKey: DEFAULT_VOICE_KEY,
      connection: null,
      player: null,
      queue: [],
      speaking: false,
      idleTimer: null,
      activeProc: null,
    };
    sessions.set(guildId, state);
  }
  return state;
}

function getTtsSession(guildId) {
  const s = sessions.get(guildId);
  if (!s) {
    return {
      voiceKey: DEFAULT_VOICE_KEY,
      boundChannelId: null,
      voiceChannelId: null,
      queueLength: 0,
      active: false,
    };
  }
  return {
    voiceKey: s.voiceKey || DEFAULT_VOICE_KEY,
    boundChannelId: s.boundChannelId || null,
    voiceChannelId: s.voiceChannelId || null,
    queueLength: s.queue.length,
    active: Boolean(s.connection),
  };
}

function setTtsVoice(guildId, voiceKey) {
  const key = TTS_VOICES[voiceKey] ? voiceKey : DEFAULT_VOICE_KEY;
  const state = ensureSessionState(guildId);
  state.voiceKey = key;
  return key;
}

function hasPendingTts(guildId) {
  const state = sessions.get(guildId);
  return Boolean(state && state.queue.length > 0);
}

function setTtsTempChannel(guildId, channelId) {
  const state = ensureSessionState(guildId);
  // Single-channel rule: strictly replaces any previously bound channel
  state.boundChannelId = channelId || null;
  state.autoVcDisabled = false;
  return state.boundChannelId;
}

function resetTtsToAutoVc(guildId) {
  const state = ensureSessionState(guildId);
  state.boundChannelId = null;
  state.autoVcDisabled = false;
  return true;
}

function unbindTtsTempChannel(guildId) {
  const state = ensureSessionState(guildId);
  const had = Boolean(state.boundChannelId) || !state.autoVcDisabled;
  state.boundChannelId = null;
  state.autoVcDisabled = true;
  return had;
}

function clearIdleTimer(state) {
  if (state?.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
}

function scheduleIdleDisconnect(state, delayMs = TTS_IDLE_MS) {
  clearIdleTimer(state);
  state.idleTimer = setTimeout(() => {
    stopTtsSession(state.guildId);
  }, delayMs);
  state.idleTimer.unref?.();
}

function killActiveProc(state) {
  if (state?.activeProc && !state.activeProc.killed) {
    try {
      state.activeProc.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
  if (state) state.activeProc = null;
}

function pauseTtsForMusic(guildId) {
  const state = sessions.get(guildId);
  if (!state) return false;

  clearIdleTimer(state);
  killActiveProc(state);
  state.speaking = false;
  state.sharedWithMusic = false;
  state.onDrainComplete = null;

  try {
    state.player?.removeAllListeners?.();
    state.player?.stop?.(true);
  } catch {
    // ignore
  }
  state.player = null;
  state.connection = null;
  return true;
}

function flushPendingTts(guildId, { connection, voiceChannelId, onDone } = {}) {
  const state = sessions.get(guildId);
  if (!state || state.queue.length === 0 || !connection) {
    onDone?.();
    return false;
  }

  // If already speaking on this shared connection, let the active drain loop pick up the new item
  if (state.sharedWithMusic && state.speaking && state.player && state.connection === connection) {
    return true;
  }

  clearIdleTimer(state);
  state.sharedWithMusic = true;
  state.onDrainComplete = typeof onDone === 'function' ? onDone : null;
  state.connection = connection;
  state.voiceChannelId = voiceChannelId || state.voiceChannelId;

  const player = createAudioPlayer({
    behaviors: { noSubscriber: NoSubscriberBehavior.Stop },
  });
  connection.subscribe(player);
  state.player = player;
  void drainTtsQueue(state);
  return true;
}

function stopTtsSession(guildId, { keepConnection = false } = {}) {
  const state = sessions.get(guildId);
  if (!state) return false;

  clearIdleTimer(state);
  killActiveProc(state);
  state.queue = [];
  state.speaking = false;
  state.boundChannelId = null;
  state.autoVcDisabled = false;
  state.sharedWithMusic = false;
  state.onDrainComplete = null;
  const prevVoiceChannelId = state.voiceChannelId;
  state.voiceChannelId = null;

  try {
    state.player?.removeAllListeners?.();
    state.player?.stop?.(true);
  } catch {
    // ignore
  }
  state.player = null;

  const conn = state.connection;
  state.connection = null;

  if (keepConnection && conn && conn.state.status !== VoiceConnectionStatus.Destroyed) {
    if (state.voiceKey === DEFAULT_VOICE_KEY) {
      sessions.delete(guildId);
    }
    return { connection: conn, voiceChannelId: prevVoiceChannelId };
  }

  try {
    if (conn && conn.state.status !== VoiceConnectionStatus.Destroyed) {
      conn.destroy();
    }
  } catch {
    // ignore
  }

  // Keep only the user's chosen voice preference cleanly if non-default
  if (state.voiceKey === DEFAULT_VOICE_KEY) {
    sessions.delete(guildId);
  }
  return true;
}

function destroyAllTts() {
  for (const guildId of [...sessions.keys()]) {
    stopTtsSession(guildId);
  }
}

async function synthesizeWithTikTok(text, voiceCode) {
  const res = await fetch('https://tiktok-tts.weilnet.workers.dev/api/generation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice: voiceCode }),
    signal: AbortSignal.timeout(7_000),
  });
  if (!res.ok) throw new Error(`TikTok TTS HTTP ${res.status}`);
  const data = await res.json();
  if (!data?.success || !data?.data) {
    throw new Error(data?.error || 'TikTok TTS returned empty audio');
  }
  const buf = Buffer.from(data.data, 'base64');
  if (buf.length < 256) throw new Error('TikTok TTS audio buffer too short');
  return buf;
}

async function synthesizeWithGoogle(text, lang) {
  const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(text)}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(7_000),
  });
  if (!res.ok) throw new Error(`Google TTS HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 256) throw new Error('Google TTS audio buffer too short');
  return buf;
}

async function synthesizeTtsBuffer(rawText, voiceKey = DEFAULT_VOICE_KEY) {
  const text = sanitizeTtsText(rawText);
  if (!text) throw new Error('Text is empty after removing links/mentions.');
  const voice = TTS_VOICES[voiceKey] || TTS_VOICES[DEFAULT_VOICE_KEY];

  try {
    return await synthesizeWithTikTok(text, voice.tiktok);
  } catch (tkErr) {
    console.warn(`[tts] TikTok TTS failed (${tkErr?.message || tkErr}); falling back to Google TTS...`);
    return synthesizeWithGoogle(text, voice.gtts);
  }
}

function playBufferThroughFfmpeg(state, mp3Buffer, { maleShift = false } = {}) {
  return new Promise((resolve) => {
    if (!state.player || !state.connection) {
      resolve();
      return;
    }

    const filters = maleShift
      ? 'aresample=48000,asetrate=48000*0.84,aresample=48000,atempo=1.19,volume=-5dB,adelay=350|350,apad=pad_dur=0.25'
      : 'aresample=48000,volume=-5dB,adelay=350|350,apad=pad_dur=0.25';

    const ffmpeg = spawn(
      resolveFfmpegBinary(),
      [
        '-loglevel', 'error',
        '-f', 'mp3',
        '-i', 'pipe:0',
        '-vn',
        '-af', filters,
        '-ar', '48000',
        '-ac', '2',
        '-f', 's16le',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    );
    state.activeProc = ffmpeg;

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(watchdog);
      state.player?.off?.(AudioPlayerStatus.Idle, onIdle);
      state.player?.off?.('error', onError);
      if (state.activeProc === ffmpeg) state.activeProc = null;
      resolve();
    };
    const watchdog = setTimeout(() => {
      try { ffmpeg.kill('SIGKILL'); } catch { /* ignore */ }
      finish();
    }, TTS_FFMPEG_TIMEOUT_MS);
    watchdog.unref?.();

    let ffmpegErr = '';
    ffmpeg.stderr.on('data', (chunk) => {
      ffmpegErr += chunk.toString();
      if (ffmpegErr.length > 1000) ffmpegErr = ffmpegErr.slice(-1000);
    });
    ffmpeg.stdin.on('error', () => {});
    ffmpeg.on('error', (err) => {
      console.error(`[tts:${state.guildId}] ffmpeg spawn error:`, err?.message || err);
      finish();
    });
    ffmpeg.on('close', (code) => {
      if (code && code !== 0 && ffmpegErr.trim()) {
        console.error(`[tts:${state.guildId}] ffmpeg failed (${code}): ${ffmpegErr.trim().split('\n').slice(-1)[0]}`);
      }
    });

    const resource = createAudioResource(ffmpeg.stdout, {
      inputType: StreamType.Raw,
      inlineVolume: false,
    });
    if (resource.encoder) {
      try {
        if (typeof resource.encoder.setBitrate === 'function') resource.encoder.setBitrate(128_000);
        if (typeof resource.encoder.setFEC === 'function') resource.encoder.setFEC(true);
      } catch {
        // Ignore encoder CTL unsupported errors
      }
    }

    const onIdle = () => finish();
    const onError = () => finish();

    state.player.once(AudioPlayerStatus.Idle, onIdle);
    state.player.once('error', onError);
    state.player.play(resource);
    ffmpeg.stdin.end(mp3Buffer);
  });
}

async function swapReaction(message, removeEmojis = [], addEmoji = null) {
  if (!message?.reactions) return;
  const botId = message.client?.user?.id;
  for (const emoji of removeEmojis) {
    if (botId) {
      await message.reactions.cache?.get(emoji)?.users?.remove(botId).catch(() => {});
    }
  }
  if (addEmoji) {
    await message.react(addEmoji).catch(() => {});
  }
}

function queueItemReaction(item, removeEmojis = [], addEmoji = null) {
  if (!item?.sourceMessage) return Promise.resolve();
  item._reactChain = (item._reactChain || Promise.resolve())
    .then(() => swapReaction(item.sourceMessage, removeEmojis, addEmoji))
    .catch(() => {});
  return item._reactChain;
}

async function drainTtsQueue(state) {
  if (state.speaking) return;
  state.speaking = true;
  clearIdleTimer(state);

  try {
    while (state.queue.length > 0 && state.connection && state.player) {
      const item = state.queue.shift();
      await queueItemReaction(item, ['🕒'], '🗣️');
      try {
        const buffer = await synthesizeTtsBuffer(item.text, item.voiceKey);
        if (!state.connection || !state.player) break;
        const voice = TTS_VOICES[item.voiceKey] || TTS_VOICES[DEFAULT_VOICE_KEY];
        console.log(`[tts:${state.guildId}] Speaking (${buffer.length}B, ${item.voiceKey})`);
        await playBufferThroughFfmpeg(state, buffer, { maleShift: Boolean(voice.maleShift) });
        await queueItemReaction(item, ['🕒', '🗣️'], '✅');
      } catch (err) {
        console.warn(`[tts:${state.guildId}] Synthesis/playback error:`, err?.message || err);
        await queueItemReaction(item, ['🕒', '🗣️'], '❌');
      }
    }
  } finally {
    state.speaking = false;
    if (state.sharedWithMusic) {
      const doneCb = state.onDrainComplete;
      state.onDrainComplete = null;
      state.sharedWithMusic = false;
      try { state.player?.stop?.(true); } catch { /* ignore */ }
      state.connection = null;
      state.player = null;
      doneCb?.();
    } else if (state.connection) {
      scheduleIdleDisconnect(state, TTS_IDLE_MS);
    }
  }
}

async function speakInVoice({ guild, voiceChannel, text, voiceKey = null, sourceMessage = null }) {
  const clean = sanitizeTtsText(text);
  if (!clean) return { ok: false, error: 'Enter some readable text for TTS.' };

  const state = ensureSessionState(guild.id);
  const chosenVoice = voiceKey && TTS_VOICES[voiceKey] ? voiceKey : state.voiceKey || DEFAULT_VOICE_KEY;

  if (state.queue.length >= MAX_TTS_QUEUE) {
    return { ok: false, error: `TTS queue is full (max ${MAX_TTS_QUEUE}).` };
  }

  // Avoid colliding with active music playback: queue TTS to read after music finishes
  try {
    const musicManager = require('../music/manager');
    const musicQueue = musicManager.getQueue(guild.id);
    if (musicQueue?.current) {
      const item = { text: clean, voiceKey: chosenVoice, sourceMessage };
      state.queue.push(item);
      if (sourceMessage) queueItemReaction(item, [], '🕒');
      return {
        ok: true,
        deferred: true,
        voiceKey: chosenVoice,
        voiceLabel: TTS_VOICES[chosenVoice].label,
        queued: state.queue.length,
      };
    }
    if (
      musicQueue &&
      !musicQueue.current &&
      musicQueue.engine === 'local' &&
      musicQueue.connection &&
      musicQueue.connection.state.status !== VoiceConnectionStatus.Destroyed &&
      musicQueue.voiceChannelId === voiceChannel.id
    ) {
      const item = { text: clean, voiceKey: chosenVoice, sourceMessage };
      state.queue.push(item);
      if (sourceMessage && state.speaking) queueItemReaction(item, [], '🕒');
      musicManager.pauseIdleForTts(guild.id);
      flushPendingTts(guild.id, {
        connection: musicQueue.connection,
        voiceChannelId: voiceChannel.id,
        onDone: () => musicManager.resumeIdleAfterTts(guild.id),
      });
      return {
        ok: true,
        deferred: false,
        voiceKey: chosenVoice,
        voiceLabel: TTS_VOICES[chosenVoice].label,
        queued: state.queue.length,
      };
    }
  } catch {
    // ignore
  }

  if (!state.connection || state.connection.state.status === VoiceConnectionStatus.Destroyed || state.voiceChannelId !== voiceChannel.id) {
    clearIdleTimer(state);
    if (state.connection && state.connection.state.status !== VoiceConnectionStatus.Destroyed) {
      try { state.connection.destroy(); } catch { /* ignore */ }
    }
    const existingConn = getVoiceConnection(guild.id);
    const canReuse =
      existingConn &&
      existingConn.state.status !== VoiceConnectionStatus.Destroyed &&
      existingConn.joinConfig?.channelId === voiceChannel.id;

    const connection = canReuse
      ? existingConn
      : joinVoiceChannel({
          channelId: voiceChannel.id,
          guildId: guild.id,
          adapterCreator: guild.voiceAdapterCreator,
          selfDeaf: true,
        });
    const player = createAudioPlayer({
      behaviors: { noSubscriber: NoSubscriberBehavior.Stop },
    });
    connection.subscribe(player);
    state.connection = connection;
    state.player = player;
    state.voiceChannelId = voiceChannel.id;

    if (connection.state.status !== VoiceConnectionStatus.Ready) {
      try {
        await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
      } catch {
        stopTtsSession(guild.id);
        return { ok: false, error: 'Could not connect to voice channel.' };
      }
    }
  }

  const item = { text: clean, voiceKey: chosenVoice, sourceMessage };
  state.queue.push(item);
  if (sourceMessage && state.speaking) queueItemReaction(item, [], '🕒');
  void drainTtsQueue(state);
  return { ok: true, voiceKey: chosenVoice, voiceLabel: TTS_VOICES[chosenVoice].label, queued: state.queue.length };
}

async function handleTtsChannelMessage(message, settings) {
  if (!message?.guild || message.author?.bot) return false;
  const state = sessions.get(message.guild.id);
  const botVoiceId = message.guild.members.me?.voice?.channelId || null;

  const isExplicitBound = Boolean(state?.boundChannelId && state.boundChannelId === message.channel.id);
  const isAutoVcChat = Boolean(
    !state?.boundChannelId &&
      !state?.autoVcDisabled &&
      message.channel.isVoiceBased?.() &&
      botVoiceId &&
      botVoiceId === message.channel.id
  );
  if (!isExplicitBound && !isAutoVcChat) return false;

  const prefix = settings?.command_prefix || 'n!';
  const raw = String(message.content || '').trim();
  if (!raw || raw.startsWith(prefix) || raw.startsWith('/')) return false;

  const vc = message.member?.voice?.channel;
  if (!vc) return false;
  if (botVoiceId && vc.id !== botVoiceId) return false;
  if (!botVoiceId && message.channel.isVoiceBased?.() && vc.id !== message.channel.id) return false;

  const res = await speakInVoice({
    guild: message.guild,
    voiceChannel: vc,
    text: raw,
    voiceKey: state?.voiceKey || DEFAULT_VOICE_KEY,
    sourceMessage: message,
  });
  return Boolean(res.ok);
}

function handleTtsVoiceStateUpdate(oldState, newState) {
  const guildId = oldState.guild?.id || newState.guild?.id;
  if (!guildId) return;
  const state = sessions.get(guildId);
  if (!state || !state.connection) return;

  const botId = oldState.client?.user?.id || newState.client?.user?.id;
  if (botId && oldState.id === botId && oldState.channelId && !newState.channelId) {
    stopTtsSession(guildId);
    return;
  }

  const ch = oldState.guild?.channels?.cache?.get(state.voiceChannelId);
  if (!ch || !ch.isVoiceBased()) return;
  const humans = ch.members.filter((m) => !m.user.bot).size;
  if (humans === 0) {
    scheduleIdleDisconnect(state, TTS_EMPTY_VC_MS);
  } else if (!state.speaking) {
    scheduleIdleDisconnect(state, TTS_IDLE_MS);
  }
}

module.exports = {
  DEFAULT_VOICE_KEY,
  MAX_TTS_CHARS,
  TTS_VOICES,
  TTS_VOICE_CHOICES,
  destroyAllTts,
  flushPendingTts,
  getTtsSession,
  handleTtsChannelMessage,
  handleTtsVoiceStateUpdate,
  hasPendingTts,
  pauseTtsForMusic,
  resetTtsToAutoVc,
  sanitizeTtsText,
  setTtsTempChannel,
  setTtsVoice,
  speakInVoice,
  stopTtsSession,
  synthesizeTtsBuffer,
  unbindTtsTempChannel,
};
