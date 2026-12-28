'use strict';

const fs = require('node:fs');
const { spawn } = require('node:child_process');
const {
  StreamType,
  VoiceConnectionStatus,
  createAudioResource,
} = require('@discordjs/voice');
const ffmpegPath = require('ffmpeg-static');
const { config } = require('../config');
const { buildYtdlpBaseArgs } = require('./search');

function resolveFfmpegBinary() {
  if (ffmpegPath && fs.existsSync(ffmpegPath)) {
    return ffmpegPath;
  }
  return 'ffmpeg';
}

function applyLocalVolume(resource, percent) {
  if (!resource?.volume) return;
  const clamped = Math.min(150, Math.max(1, Number(percent) || 50));
  // Calibrated headroom: 100% = 0.50 linear (-6dB), 150% = ~0.86 (never clips 1.0)
  const gain = Math.min(0.9, Math.pow(clamped / 100, 1.35) * 0.5);
  resource.volume.setVolume(gain);
}

function killActiveProcesses(queue) {
  try {
    queue.activeResource?.playStream?.destroy?.();
  } catch {
    // Ignore stream destroy errors
  }
  queue.activeResource = null;

  for (const proc of queue.activeProcs) {
    if (!proc) continue;
    try {
      proc.stdout?.unpipe?.();
      proc.stdout?.destroy?.();
      proc.stdin?.destroy?.();
    } catch {
      // Ignore stream cleanup errors
    }
    if (!proc.killed) {
      try {
        if (process.platform !== 'win32' && proc.pid) {
          process.kill(-proc.pid, 'SIGKILL');
        } else {
          proc.kill('SIGKILL');
        }
      } catch {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore already-exited child processes
        }
      }
    }
  }
  queue.activeProcs = [];
}

function ensureSubscribed(queue) {
  if (!queue || queue.engine !== 'local' || !queue.connection || !queue.player) return;
  if (queue.connection.state?.status === VoiceConnectionStatus.Destroyed) return;
  if (queue.connection.state?.subscription?.player !== queue.player) {
    queue.subscription = queue.connection.subscribe(queue.player);
  }
}

function createAudioStream(queue, track, gen = queue.streamGen) {
  const ffmpegBinary = resolveFfmpegBinary();

  const ytdlp = spawn(
    config.ytdlpPath,
    [
      '-f', 'bestaudio[acodec=opus]/bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio/best',
      '--retries', '0',
      '--fragment-retries', '0',
      '--no-continue',
      '--no-part',
      '-o', '-',
      ...buildYtdlpBaseArgs(),
      track.streamUrl || track.webpageUrl,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' }
  );

  const ffmpeg = spawn(
    ffmpegBinary,
    [
      '-loglevel', 'error',
      '-i', 'pipe:0',
      '-vn',
      '-af', 'highpass=f=20,volume=-6dB',
      '-ar', '48000',
      '-ac', '2',
      '-f', 's16le',
      'pipe:1',
    ],
    { stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' }
  );
  console.log(
    `[music:${queue.guildId}] [gen=${gen}] start title="${track.title}" url=${track.streamUrl || track.webpageUrl} ytdlpPid=${ytdlp.pid} ffmpegPid=${ffmpeg.pid}`
  );

  let ytdlpErr = '';
  let ffmpegErr = '';

  ytdlp.stderr.on('data', (chunk) => {
    ytdlpErr += chunk.toString();
    if (ytdlpErr.length > 2000) ytdlpErr = ytdlpErr.slice(-2000);
  });
  ffmpeg.stderr.on('data', (chunk) => {
    ffmpegErr += chunk.toString();
    if (ffmpegErr.length > 2000) ffmpegErr = ffmpegErr.slice(-2000);
  });

  ytdlp.on('error', (error) => {
    if (gen !== queue.streamGen || queue.destroying) return;
    console.error(`[music:${queue.guildId}] [gen=${gen}] yt-dlp spawn error:`, error.message);
  });
  ffmpeg.on('error', (error) => {
    if (gen !== queue.streamGen || queue.destroying) return;
    console.error(`[music:${queue.guildId}] [gen=${gen}] ffmpeg spawn error:`, error.message);
  });

  ytdlp.stdout.on('error', () => {});
  ffmpeg.stdin.on('error', () => {});
  ytdlp.stdout.pipe(ffmpeg.stdin);

  queue.activeProcs = [ytdlp, ffmpeg];

  const resource = createAudioResource(ffmpeg.stdout, {
    inputType: StreamType.Raw,
    inlineVolume: true,
  });
  if (resource.encoder) {
    try {
      if (typeof resource.encoder.setBitrate === 'function') resource.encoder.setBitrate(128_000);
      if (typeof resource.encoder.setFEC === 'function') resource.encoder.setFEC(true);
      if (typeof resource.encoder.setPLP === 'function') resource.encoder.setPLP(0.05);
      const rawEnc = resource.encoder.encoder;
      const applyCtl = rawEnc?.applyEncoderCTL || rawEnc?.encoderCTL;
      if (typeof applyCtl === 'function') {
        applyCtl.call(rawEnc, 4010, 10);   // OPUS_SET_COMPLEXITY = 10 (max quality)
        applyCtl.call(rawEnc, 4024, 3002); // OPUS_SET_SIGNAL = OPUS_SIGNAL_MUSIC
      }
    } catch {
      // Ignore encoder CTL unsupported errors
    }
  }
  applyLocalVolume(resource, queue.volume);
  queue.activeResource = resource;

  ytdlp.on('close', (code, signal) => {
    if (gen !== queue.streamGen || queue.destroying) return;
    console.log(`[music:${queue.guildId}] [gen=${gen}] ytdlp close code=${code} signal=${signal || 'none'}`);
    if (queue.skipping) return;
    if (code && code !== 0) {
      const lastLine = ytdlpErr.trim().split('\n').slice(-1)[0] || `exit ${code}`;
      console.error(`[music:${queue.guildId}] [gen=${gen}] yt-dlp stream failed (${track.source}): ${lastLine}`);
      const isYoutubeTarget =
        /(?:youtube\.com|youtu\.be)/i.test(String(track.streamUrl || track.webpageUrl || '')) ||
        ['youtube', 'yt music', 'spotify', 'apple music', 'deezer', 'joox'].includes(
          String(track.source || '').toLowerCase()
        );
      if (queue.current === track && (resource.playbackDuration || 0) < 3_000 && isYoutubeTarget) {
        if (Array.isArray(track._altStreamUrls) && track._altStreamUrls.length > 0) {
          const [nextAltUrl, ...remainingAlts] = track._altStreamUrls;
          queue.fallbackTrack = {
            ...track,
            streamUrl: nextAltUrl,
            _altStreamUrls: remainingAlts,
            _triedAlt: true,
          };
        } else if (!track.ytFailedStream) {
          queue.fallbackTrack = { ...track, ytFailedStream: true };
        }
      }
    }
  });

  ffmpeg.on('close', (code) => {
    if (gen !== queue.streamGen || queue.skipping || queue.destroying) return;
    if (code && code !== 0) {
      const lastLine = ffmpegErr.trim().split('\n').slice(-1)[0] || `exit ${code}`;
      console.error(`[music:${queue.guildId}] [gen=${gen}] ffmpeg failed: ${lastLine}`);
    }
  });

  return resource;
}

module.exports = {
  applyLocalVolume,
  createAudioStream,
  ensureSubscribed,
  killActiveProcesses,
  resolveFfmpegBinary,
};
