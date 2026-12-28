'use strict';

const fs = require('node:fs');
const { spawn } = require('node:child_process');
const {
  AudioPlayerStatus,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
} = require('@discordjs/voice');
const ffmpegPath = require('ffmpeg-static');
const { EdgeTTS } = require('edge-tts-universal');

const DEFAULT_VOICE_KEY = 'id-male';
const MAX_TTS_CHARS = 200;
const MAX_TTS_QUEUE = 15;
const TTS_IDLE_MS = 5 * 60_000;
const TTS_EMPTY_VC_MS = 60_000;

const TTS_VOICES = {
  'id-male': { label: 'Indonesian · Male (Ardi)', edge: 'id-ID-ArdiNeural', gtts: 'id' },
  'id-female': { label: 'Indonesian · Female (Gadis)', edge: 'id-ID-GadisNeural', gtts: 'id' },
  'en-male': { label: 'English · Male (Guy)', edge: 'en-US-GuyNeural', gtts: 'en' },
  'en-female': { label: 'English · Female (Aria)', edge: 'en-US-AriaNeural', gtts: 'en' },
  'ja-male': { label: 'Japanese · Male (Keita)', edge: 'ja-JP-KeitaNeural', gtts: 'ja' },
  'ja-female': { label: 'Japanese · Female (Nanami)', edge: 'ja-JP-NanamiNeural', gtts: 'ja' },
  'ko-male': { label: 'Korean · Male (InJoon)', edge: 'ko-KR-InJoonNeural', gtts: 'ko' },
  'ko-female': { label: 'Korean · Female (SunHi)', edge: 'ko-KR-SunHiNeural', gtts: 'ko' },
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

function setTtsTempChannel(guildId, channelId) {
  const state = ensureSessionState(guildId);
  // Single-channel rule: strictly replaces any previously bound channel
  state.boundChannelId = channelId || null;
  return state.boundChannelId;
}

function unbindTtsTempChannel(guildId) {
  const state = sessions.get(guildId);
  if (!state) return false;
  const had = Boolean(state.boundChannelId);
  state.boundChannelId = null;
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

function stopTtsSession(guildId) {
  const state = sessions.get(guildId);
  if (!state) return false;

  clearIdleTimer(state);
  killActiveProc(state);
  state.queue = [];
  state.speaking = false;
  state.boundChannelId = null;
  state.voiceChannelId = null;

  try {
    state.player?.stop?.(true);
  } catch {
    // ignore
  }
  state.player = null;

  try {
    if (state.connection && state.connection.state.status !== VoiceConnectionStatus.Destroyed) {
      state.connection.destroy();
    }
  } catch {
    // ignore
  }
  state.connection = null;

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

async function synthesizeWithEdge(text, voiceName) {
  const instance = new EdgeTTS(text, voiceName);
  const result = await instance.synthesize();
  const audio = result?.audio;
  if (!audio) throw new Error('Empty Edge TTS audio payload');
  if (Buffer.isBuffer(audio)) return audio;
  if (typeof audio.arrayBuffer === 'function') {
    return Buffer.from(await audio.arrayBuffer());
  }
  return Buffer.from(audio);
}

async function synthesizeWithGoogle(text, lang) {
  const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(text)}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0',
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Google TTS HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function synthesizeTtsBuffer(rawText, voiceKey = DEFAULT_VOICE_KEY) {
  const text = sanitizeTtsText(rawText);
  if (!text) throw new Error('Text is empty after removing links/mentions.');
  const voice = TTS_VOICES[voiceKey] || TTS_VOICES[DEFAULT_VOICE_KEY];

  try {
    return await synthesizeWithEdge(text, voice.edge);
  } catch (edgeErr) {
    console.warn(`[tts] Edge TTS failed (${edgeErr?.message || edgeErr}); falling back to Google TTS...`);
    return synthesizeWithGoogle(text, voice.gtts);
  }
}

function playBufferThroughFfmpeg(state, mp3Buffer) {
  return new Promise((resolve) => {
    if (!state.player || !state.connection) {
      resolve();
      return;
    }

    const ffmpeg = spawn(
      resolveFfmpegBinary(),
      [
        '-loglevel', 'error',
        '-i', 'pipe:0',
        '-vn',
        '-ar', '48000',
        '-ac', '2',
        '-f', 's16le',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    );
    state.activeProc = ffmpeg;

    ffmpeg.stdin.on('error', () => {});
    ffmpeg.on('error', () => {
      if (state.activeProc === ffmpeg) state.activeProc = null;
      resolve();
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

    const onIdle = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      state.player?.off?.(AudioPlayerStatus.Idle, onIdle);
      state.player?.off?.('error', onError);
      if (state.activeProc === ffmpeg) state.activeProc = null;
    };

    state.player.once(AudioPlayerStatus.Idle, onIdle);
    state.player.once('error', onError);
    state.player.play(resource);
    ffmpeg.stdin.end(mp3Buffer);
  });
}

async function drainTtsQueue(state) {
  if (state.speaking) return;
  state.speaking = true;
  clearIdleTimer(state);

  try {
    while (state.queue.length > 0 && state.connection && state.player) {
      const item = state.queue.shift();
      try {
        const buffer = await synthesizeTtsBuffer(item.text, item.voiceKey);
        if (!state.connection || !state.player) break;
        await playBufferThroughFfmpeg(state, buffer);
      } catch (err) {
        console.warn(`[tts:${state.guildId}] Synthesis/playback error:`, err?.message || err);
      }
    }
  } finally {
    state.speaking = false;
    if (state.connection) {
      scheduleIdleDisconnect(state, TTS_IDLE_MS);
    }
  }
}

async function speakInVoice({ guild, voiceChannel, text, voiceKey = null }) {
  const clean = sanitizeTtsText(text);
  if (!clean) return { ok: false, error: 'Enter some readable text for TTS.' };

  // Avoid colliding with active music playback (lazy require avoids circular dep)
  try {
    const musicManager = require('../music/manager');
    const musicQueue = musicManager.getQueue(guild.id);
    if (musicQueue?.current) {
      return { ok: false, error: 'Music is currently playing. Stop music first before using TTS.' };
    }
    if (musicQueue) {
      musicManager.stop(guild.id);
    }
  } catch {
    // ignore
  }

  const state = ensureSessionState(guild.id);
  const chosenVoice = voiceKey && TTS_VOICES[voiceKey] ? voiceKey : state.voiceKey || DEFAULT_VOICE_KEY;

  if (state.queue.length >= MAX_TTS_QUEUE) {
    return { ok: false, error: `TTS queue is full (max ${MAX_TTS_QUEUE}).` };
  }

  if (!state.connection || state.connection.state.status === VoiceConnectionStatus.Destroyed || state.voiceChannelId !== voiceChannel.id) {
    clearIdleTimer(state);
    if (state.connection && state.connection.state.status !== VoiceConnectionStatus.Destroyed) {
      try { state.connection.destroy(); } catch { /* ignore */ }
    }
    const connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: true,
    });
    const player = createAudioPlayer();
    connection.subscribe(player);
    state.connection = connection;
    state.player = player;
    state.voiceChannelId = voiceChannel.id;

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
    } catch {
      stopTtsSession(guild.id);
      return { ok: false, error: 'Could not connect to voice channel.' };
    }
  }

  state.queue.push({ text: clean, voiceKey: chosenVoice });
  void drainTtsQueue(state);
  return { ok: true, voiceKey: chosenVoice, voiceLabel: TTS_VOICES[chosenVoice].label, queued: state.queue.length };
}

async function handleTtsChannelMessage(message, settings) {
  if (!message?.guild || message.author?.bot) return false;
  const state = sessions.get(message.guild.id);
  if (!state?.boundChannelId || state.boundChannelId !== message.channel.id) return false;

  const prefix = settings?.command_prefix || 'n!';
  const raw = String(message.content || '').trim();
  if (!raw || raw.startsWith(prefix) || raw.startsWith('/')) return false;

  const vc = message.member?.voice?.channel;
  if (!vc) return false;
  if (state.voiceChannelId && vc.id !== state.voiceChannelId) return false;

  const res = await speakInVoice({
    guild: message.guild,
    voiceChannel: vc,
    text: raw,
    voiceKey: state.voiceKey,
  });
  if (res.ok) {
    await message.react('🗣️').catch(() => {});
  }
  return true;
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
  getTtsSession,
  handleTtsChannelMessage,
  handleTtsVoiceStateUpdate,
  sanitizeTtsText,
  setTtsTempChannel,
  setTtsVoice,
  speakInVoice,
  stopTtsSession,
  synthesizeTtsBuffer,
  unbindTtsTempChannel,
};
