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
  ai_chatter_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  chatter_mode VARCHAR(16) NOT NULL DEFAULT 'tongkrongan',
  chatter_mode_switched_at TIMESTAMPTZ,
  temp_vc_channel_id VARCHAR(32),
  temp_vc_category_id VARCHAR(32),
  command_prefix VARCHAR(10) NOT NULL DEFAULT 'n!',
  goodbye_channel_id VARCHAR(32),
  goodbye_message TEXT,
  starboard_channel_id VARCHAR(32),
  starboard_threshold INTEGER NOT NULL DEFAULT 3,
  automod_anti_invite BOOLEAN NOT NULL DEFAULT FALSE,
  automod_max_mentions INTEGER NOT NULL DEFAULT 0,
  automod_bad_words JSONB NOT NULL DEFAULT '[]'::jsonb,
  automod_flood_limit INTEGER NOT NULL DEFAULT 0,
  automod_flood_window_sec INTEGER NOT NULL DEFAULT 5,
  automod_flood_timeout_min INTEGER NOT NULL DEFAULT 0,
  role_persist_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  suggest_channel_id VARCHAR(32),
  counting_channel_id VARCHAR(32),
  warn_timeout_threshold INTEGER NOT NULL DEFAULT 0,
  warn_timeout_minutes INTEGER NOT NULL DEFAULT 60,
  warn_kick_threshold INTEGER NOT NULL DEFAULT 0,
  honeypot_channel_id VARCHAR(32),
  honeypot_action VARCHAR(16) NOT NULL DEFAULT 'timeout',
  booster_channel_id VARCHAR(32),
  booster_role_id VARCHAR(32),
  booster_message TEXT,
  birthday_channel_id VARCHAR(32),
  weekly_channel_id VARCHAR(32),
  weekly_role_id VARCHAR(32),
  weekly_last_recap_at TIMESTAMPTZ,
  voice_xp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  default_music_volume INTEGER NOT NULL DEFAULT 50,
  music_channel_id VARCHAR(32),
  music_channel_message_id VARCHAR(32),
  ticket_category_id VARCHAR(32),
  ticket_support_role_id VARCHAR(32),
  report_channel_id VARCHAR(32),
  confess_channel_id VARCHAR(32),
  qotd_channel_id VARCHAR(32),
  qotd_last_posted_date VARCHAR(16),
  wordchain_channel_id VARCHAR(32),
  anniversary_channel_id VARCHAR(32),
  anniversary_last_date VARCHAR(16),
  weekend_double_xp BOOLEAN NOT NULL DEFAULT FALSE,
  gg_rewards_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  log_message_channel_id VARCHAR(32),
  log_mod_channel_id VARCHAR(32),
  log_member_channel_id VARCHAR(32),
  log_voice_channel_id VARCHAR(32),
  log_server_channel_id VARCHAR(32),
  log_disabled_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  log_ignored_channels JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS audit_log_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS log_message_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS log_mod_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS log_member_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS log_voice_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS log_server_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS log_disabled_categories JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS log_ignored_channels JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS auto_role_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS chatter_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS ambient_chatter_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS ai_chatter_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS chatter_mode VARCHAR(16) NOT NULL DEFAULT 'tongkrongan';

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS chatter_mode_switched_at TIMESTAMPTZ;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS temp_vc_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS temp_vc_category_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS command_prefix VARCHAR(10) NOT NULL DEFAULT 'n!';

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS goodbye_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS goodbye_message TEXT;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS starboard_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS starboard_threshold INTEGER NOT NULL DEFAULT 3;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS automod_anti_invite BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS automod_max_mentions INTEGER NOT NULL DEFAULT 0;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS automod_bad_words JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS automod_flood_limit INTEGER NOT NULL DEFAULT 0;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS automod_flood_window_sec INTEGER NOT NULL DEFAULT 5;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS automod_flood_timeout_min INTEGER NOT NULL DEFAULT 0;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS role_persist_enabled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS suggest_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS counting_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS warn_timeout_threshold INTEGER NOT NULL DEFAULT 0;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS warn_timeout_minutes INTEGER NOT NULL DEFAULT 60;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS warn_kick_threshold INTEGER NOT NULL DEFAULT 0;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS honeypot_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS honeypot_action VARCHAR(16) NOT NULL DEFAULT 'timeout';

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS booster_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS booster_role_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS booster_message TEXT;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS birthday_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS weekly_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS weekly_role_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS weekly_last_recap_at TIMESTAMPTZ;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS voice_xp_enabled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS default_music_volume INTEGER NOT NULL DEFAULT 100;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS music_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS music_channel_message_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS ticket_category_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS ticket_support_role_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS report_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS confess_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS qotd_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS qotd_last_posted_date VARCHAR(16);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS wordchain_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS anniversary_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS anniversary_last_date VARCHAR(16);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS weekend_double_xp BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS gg_rewards_enabled BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS discord_bot.user_levels (
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  xp BIGINT NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 0,
  messages_count INTEGER NOT NULL DEFAULT 0,
  weekly_messages INTEGER NOT NULL DEFAULT 0,
  voice_minutes INTEGER NOT NULL DEFAULT 0,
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

CREATE TABLE IF NOT EXISTS discord_bot.reminders (
  id BIGSERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  message TEXT NOT NULL,
  remind_at TIMESTAMPTZ NOT NULL,
  sent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_discord_reminders_due
  ON discord_bot.reminders (sent, remind_at);

CREATE TABLE IF NOT EXISTS discord_bot.tags (
  guild_id VARCHAR(32) NOT NULL,
  name VARCHAR(40) NOT NULL,
  content TEXT NOT NULL,
  created_by VARCHAR(32) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, name)
);

CREATE TABLE IF NOT EXISTS discord_bot.self_roles (
  guild_id VARCHAR(32) NOT NULL,
  role_id VARCHAR(32) NOT NULL,
  description VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, role_id)
);

CREATE TABLE IF NOT EXISTS discord_bot.starboard_entries (
  guild_id VARCHAR(32) NOT NULL,
  source_message_id VARCHAR(32) NOT NULL,
  source_channel_id VARCHAR(32) NOT NULL,
  starboard_message_id VARCHAR(32) NOT NULL,
  star_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, source_message_id)
);

CREATE TABLE IF NOT EXISTS discord_bot.tickets (
  channel_id VARCHAR(32) PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  owner_id VARCHAR(32) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS discord_bot.autoroles (
  guild_id VARCHAR(32) NOT NULL,
  role_id VARCHAR(32) NOT NULL,
  delay_minutes INTEGER NOT NULL DEFAULT 0,
  humans_only BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, role_id)
);

CREATE TABLE IF NOT EXISTS discord_bot.pending_autoroles (
  id BIGSERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  role_id VARCHAR(32) NOT NULL,
  grant_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_discord_pending_autoroles_due
  ON discord_bot.pending_autoroles (grant_at ASC);

CREATE TABLE IF NOT EXISTS discord_bot.persisted_roles (
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  role_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS discord_bot.highlights (
  id BIGSERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  keyword VARCHAR(40) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (guild_id, user_id, keyword)
);

CREATE INDEX IF NOT EXISTS idx_discord_highlights_guild
  ON discord_bot.highlights (guild_id);

CREATE TABLE IF NOT EXISTS discord_bot.temp_bans (
  id BIGSERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  moderator_id VARCHAR(32) NOT NULL,
  reason TEXT NOT NULL DEFAULT 'Tempban',
  unban_at TIMESTAMPTZ NOT NULL,
  unbanned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_discord_temp_bans_due
  ON discord_bot.temp_bans (unbanned, unban_at ASC);

CREATE TABLE IF NOT EXISTS discord_bot.auto_messages (
  id BIGSERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  title VARCHAR(200),
  content TEXT NOT NULL,
  interval_sec INTEGER NOT NULL,
  next_run_at TIMESTAMPTZ NOT NULL,
  created_by VARCHAR(32) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_discord_auto_messages_due
  ON discord_bot.auto_messages (next_run_at ASC);

ALTER TABLE discord_bot.user_levels
  ADD COLUMN IF NOT EXISTS weekly_messages INTEGER NOT NULL DEFAULT 0;

ALTER TABLE discord_bot.user_levels
  ADD COLUMN IF NOT EXISTS voice_minutes INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS discord_bot.suggestions (
  id BIGSERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  message_id VARCHAR(32),
  author_id VARCHAR(32) NOT NULL,
  content TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open',
  review_note TEXT,
  votes JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS discord_bot.counting_state (
  guild_id VARCHAR(32) PRIMARY KEY,
  current_count INTEGER NOT NULL DEFAULT 0,
  last_user_id VARCHAR(32),
  high_score INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS discord_bot.birthdays (
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  birth_month SMALLINT NOT NULL,
  birth_day SMALLINT NOT NULL,
  last_wished_year INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS discord_bot.confessions (
  id BIGSERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  author_id VARCHAR(32) NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  message_id VARCHAR(32),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_discord_confessions_guild
  ON discord_bot.confessions (guild_id, created_at DESC);

CREATE TABLE IF NOT EXISTS discord_bot.wordchain_state (
  guild_id VARCHAR(32) PRIMARY KEY,
  last_word VARCHAR(64),
  last_user_id VARCHAR(32),
  streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  used_words JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS discord_bot.reputations (
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  rep_count INTEGER NOT NULL DEFAULT 0,
  last_given_at TIMESTAMPTZ,
  PRIMARY KEY (guild_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_discord_reputations_guild
  ON discord_bot.reputations (guild_id, rep_count DESC);

CREATE TABLE IF NOT EXISTS discord_bot.marriages (
  guild_id VARCHAR(32) NOT NULL,
  user_a VARCHAR(32) NOT NULL,
  user_b VARCHAR(32) NOT NULL,
  married_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_a)
);

CREATE TABLE IF NOT EXISTS discord_bot.game_stats (
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  game_type VARCHAR(24) NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  current_streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_id, game_type)
);

CREATE INDEX IF NOT EXISTS idx_discord_game_stats_guild
  ON discord_bot.game_stats (guild_id, game_type, wins DESC, best_streak DESC);

CREATE TABLE IF NOT EXISTS discord_bot.mod_cases (
  id BIGSERIAL PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  case_number INTEGER NOT NULL,
  action VARCHAR(40) NOT NULL,
  moderator_id VARCHAR(32),
  target_id VARCHAR(32),
  reason TEXT,
  duration VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (guild_id, case_number)
);

CREATE INDEX IF NOT EXISTS idx_discord_mod_cases_guild
  ON discord_bot.mod_cases (guild_id, case_number DESC);

CREATE TABLE IF NOT EXISTS discord_bot.message_cache (
  message_id VARCHAR(32) PRIMARY KEY,
  guild_id VARCHAR(32) NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  author_id VARCHAR(32) NOT NULL,
  author_tag VARCHAR(100) NOT NULL,
  author_avatar TEXT,
  content TEXT,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_discord_message_cache_guild_created
  ON discord_bot.message_cache (guild_id, created_at DESC);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS log_voice_media_enabled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS level_up_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS xp_boost_multiplier REAL NOT NULL DEFAULT 1;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS xp_boost_expires_at TIMESTAMPTZ;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS xp_boost_label TEXT;

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS ai_chatter_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS holiday_channel_id VARCHAR(32);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS holiday_last_posted_key VARCHAR(64);

ALTER TABLE discord_bot.guild_settings
  ADD COLUMN IF NOT EXISTS holiday_ping_everyone BOOLEAN NOT NULL DEFAULT FALSE;
