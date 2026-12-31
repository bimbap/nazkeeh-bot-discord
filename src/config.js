'use strict';

const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const BOT_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(BOT_ROOT, '..', '..');
const BOT_ENV_PATH = path.join(BOT_ROOT, '.env');
const SHARED_DB_ENV_PATH = path.join(REPO_ROOT, 'database', '.env');

if (fs.existsSync(BOT_ENV_PATH)) {
  dotenv.config({ path: BOT_ENV_PATH, override: false });
}

if (fs.existsSync(SHARED_DB_ENV_PATH)) {
  dotenv.config({ path: SHARED_DB_ENV_PATH, override: false });
}

function cleanValue(raw) {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (/^<.*>$/.test(trimmed)) return '';
  return trimmed;
}

function toPositiveInt(raw, fallback) {
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const databaseUrl = cleanValue(process.env.DATABASE_URL);
const dbSslEnabled = cleanValue(process.env.DB_POSTGRESDB_SSL_ENABLED).toLowerCase() !== 'false';

const config = {
  token: cleanValue(process.env.DISCORD_TOKEN),
  clientId: cleanValue(process.env.DISCORD_CLIENT_ID),
  guildId: cleanValue(process.env.DISCORD_GUILD_ID),
  statusText: cleanValue(process.env.BOT_STATUS_TEXT) || 'Nazkeeh Squad | /help',
  defaultPrefix: cleanValue(process.env.BOT_DEFAULT_PREFIX) || 'n!',
  xpCooldownMs: toPositiveInt(process.env.XP_COOLDOWN_SEC, 30) * 1000,
  musicIdleTimeoutMs: toPositiveInt(process.env.MUSIC_IDLE_TIMEOUT_SEC, 300) * 1000,
  musicIdlePromptMs: toPositiveInt(process.env.MUSIC_IDLE_PROMPT_SEC, 180) * 1000,
  musicIdleGraceMs: toPositiveInt(process.env.MUSIC_IDLE_GRACE_SEC, 120) * 1000,
  musicIdleExtendMs: toPositiveInt(process.env.MUSIC_IDLE_EXTEND_SEC, 600) * 1000,
  ytdlpPath: cleanValue(process.env.YTDLP_PATH) || 'yt-dlp',
  ytdlpCookiesPath: cleanValue(process.env.YTDLP_COOKIES_PATH),
  health: {
    enabled: cleanValue(process.env.HEALTH_ENABLED).toLowerCase() !== 'false',
    host: cleanValue(process.env.HEALTH_HOST) || '127.0.0.1',
    port: toPositiveInt(process.env.HEALTH_PORT, 3890),
  },
  lavalink: {
    enabled:
      Boolean(cleanValue(process.env.LAVALINK_HOST)) &&
      cleanValue(process.env.LAVALINK_ENABLED).toLowerCase() === 'true',
    host: cleanValue(process.env.LAVALINK_HOST),
    port: toPositiveInt(process.env.LAVALINK_PORT, 2333),
    password: cleanValue(process.env.LAVALINK_PASSWORD) || 'youshallnotpass',
    secure: cleanValue(process.env.LAVALINK_SECURE).toLowerCase() === 'true',
  },
  geminiApiKey: cleanValue(process.env.GEMINI_API_KEY),
  geminiModel: cleanValue(process.env.GEMINI_MODEL) || 'gemini-3.5-flash-lite',
  db: {
    connectionString: databaseUrl,
    host: cleanValue(process.env.DB_POSTGRESDB_HOST),
    port: toPositiveInt(process.env.DB_POSTGRESDB_PORT, 5432),
    database: cleanValue(process.env.DB_POSTGRESDB_DATABASE),
    user: cleanValue(process.env.DB_POSTGRESDB_USER),
    password: cleanValue(process.env.DB_POSTGRESDB_PASSWORD),
    sslEnabled: dbSslEnabled,
  },
};

function requireBotCredentials({ requireClientId = false } = {}) {
  const missing = [];
  if (!config.token) missing.push('DISCORD_TOKEN');
  if (requireClientId && !config.clientId) missing.push('DISCORD_CLIENT_ID');

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(', ')}. Copy .env.example to .env and fill them in.`
    );
  }
}

module.exports = {
  config,
  requireBotCredentials,
};
