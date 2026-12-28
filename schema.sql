-- Isolated PostgreSQL 17 schema for Nazkeeh Discord Bot v2.0
-- Does NOT touch any n8n or Job Hunter tables in public.*

CREATE SCHEMA IF NOT EXISTS discord_bot;

CREATE TABLE IF NOT EXISTS discord_bot.warnings (
  id BIGSERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  moderator_id VARCHAR(32) NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_discord_warnings_guild_user
  ON discord_bot.warnings (guild_id, user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS discord_bot.guild_settings (
  guild_id VARCHAR(32) PRIMARY KEY,
  welcome_channel_id VARCHAR(32),
  welcome_message TEXT,
  audit_log_channel_id VARCHAR(32),
  auto_role_id VARCHAR(32),
  chatter_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ambient_chatter_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  temp_vc_channel_id VARCHAR(32),
  temp_vc_category_id VARCHAR(32),
  command_prefix VARCHAR(10) NOT NULL DEFAULT 'n!',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS audit_log_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS auto_role_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS chatter_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS ambient_chatter_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS temp_vc_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS temp_vc_category_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS command_prefix VARCHAR(10) NOT NULL DEFAULT 'n!';

CREATE TABLE IF NOT EXISTS discord_bot.user_levels (
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  xp BIGINT NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 0,
  messages_count INTEGER NOT NULL DEFAULT 0,
  daily_streak INTEGER NOT NULL DEFAULT 0,
  last_daily_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_id)
);

ALTER TABLE discord_bot.user_levels
  ADD COLUMN IF NOT EXISTS daily_streak INTEGER NOT NULL DEFAULT 0;

ALTER TABLE discord_bot.user_levels
  ADD COLUMN IF NOT EXISTS last_daily_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_discord_levels_guild_xp
  ON discord_bot.user_levels (guild_id, xp DESC);

CREATE TABLE IF NOT EXISTS discord_bot.level_roles (
  guild_id VARCHAR(32) NOT NULL,
  level INTEGER NOT NULL,
  role_id VARCHAR(32) NOT NULL,
  PRIMARY KEY (guild_id, level)
);

CREATE TABLE IF NOT EXISTS discord_bot.xp_ignored_channels (
  guild_id VARCHAR(32) NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  PRIMARY KEY (guild_id, channel_id)
);

CREATE TABLE IF NOT EXISTS discord_bot.custom_replies (
  guild_id VARCHAR(32) NOT NULL,
  trigger_text VARCHAR(80) NOT NULL,
  reply_text TEXT NOT NULL,
  image_url TEXT,
  created_by VARCHAR(32) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, trigger_text)
);

ALTER TABLE discord_bot.custom_replies
  ADD COLUMN IF NOT EXISTS image_url TEXT;

CREATE TABLE IF NOT EXISTS discord_bot.afk_users (
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  reason TEXT NOT NULL DEFAULT 'AFK',
  set_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS discord_bot.temp_voice_channels (
  channel_id VARCHAR(32) PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  owner_id VARCHAR(32) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS discord_bot.polls (
  message_id VARCHAR(32) PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  question TEXT NOT NULL,
  options JSONB NOT NULL,
  votes JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by VARCHAR(32) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS discord_bot.giveaways (
  message_id VARCHAR(32) PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  prize TEXT NOT NULL,
  winner_count INTEGER NOT NULL DEFAULT 1,
  host_id VARCHAR(32) NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  ended BOOLEAN NOT NULL DEFAULT FALSE,
  entries JSONB NOT NULL DEFAULT '[]'::jsonb,
  winners JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_discord_giveaways_active
  ON discord_bot.giveaways (ended, ends_at);
