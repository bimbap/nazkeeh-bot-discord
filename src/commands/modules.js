'use strict';

const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const {
  getGuildSettings,
  setAnniversaryChannel,
  setBirthdayChannel,
  setBoosterConfig,
  setConfessChannel,
  setCountingChannel,
  setHoneypotConfig,
  setHolidayChannel,
  setLevelUpChannel,
  setMusicRequestChannel,
  setQotdChannel,
  setReportChannel,
  setSuggestChannel,
  setVoiceXpEnabled,
  setWarnEscalation,
  setWeeklyRecapConfig,
  setWordchainChannel,
  setXpBonuses,
} = require('../db/repository');
const { buildHolidayCard, getHolidaysForYear, getUpcomingHolidays } = require('../features/holidays');
const { getWibDateKey, postQotdForGuild } = require('../features/qotd');
const {
  buildLiveNowPlayingPayload,
  buildRequestChannelIdlePayload,
} = require('../features/musicUi');
const {
  bindPersistentCard,
  getQueue,
  unbindPersistentCard,
} = require('../music/manager');
const { getActiveXpBoost } = require('../features/leveling');
const { runWeeklyRecapForGuild } = require('../features/scheduler');
const { invalidateChatterCache } = require('../social/cache');
const { COLORS, EPHEMERAL, EPHEMERAL_V2, buildContainer, v2Payload } = require('../ui/v2');

function roleBlocked(role, guildId, botMember) {
  return role.managed || role.id === guildId || Boolean(botMember && role.position >= botMember.roles.highest.position);
}

function missingChannelPerms(channel, botMember, requireManage = false) {
  if (!channel || !botMember) return null;
  const perms = channel.permissionsFor(botMember);
  const missing = [];
  if (!perms?.has(PermissionFlagsBits.ViewChannel)) missing.push('View Channel');
  if (!perms?.has(PermissionFlagsBits.SendMessages)) missing.push('Send Messages');
  if (requireManage && !perms?.has(PermissionFlagsBits.ManageMessages)) missing.push('Manage Messages');
  return missing.length > 0 ? `Bot is missing permission(s) in ${channel}: **${missing.join(', ')}**.` : null;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('modules')
    .setDescription('Configure optional server modules (all off by default).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub.setName('status').setDescription('Show status of all optional modules.'))
    .addSubcommand((sub) =>
      sub
        .setName('suggest')
        .setDescription('Enable or disable Suggestion Box.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Suggestions channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('counting')
        .setDescription('Enable or disable Counting Game.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Counting channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('warn-escalation-set')
        .setDescription('Auto-timeout/kick when warnings reach thresholds (0 disables).')
        .addIntegerOption((opt) => opt.setName('timeout_at').setDescription('Warnings for timeout (0-20).').setMinValue(0).setMaxValue(20).setRequired(true))
        .addIntegerOption((opt) => opt.setName('timeout_min').setDescription('Timeout duration minutes (5-40320).').setMinValue(5).setMaxValue(40320))
        .addIntegerOption((opt) => opt.setName('kick_at').setDescription('Warnings for kick (0-20).').setMinValue(0).setMaxValue(20))
    )
    .addSubcommand((sub) =>
      sub
        .setName('honeypot')
        .setDescription('Enable or disable the spam-trap Honeypot channel.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Trap channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addStringOption((opt) =>
          opt
            .setName('action')
            .setDescription('Action to take.')
            .addChoices(
              { name: 'Timeout 24h', value: 'timeout' },
              { name: 'Kick', value: 'kick' },
              { name: 'Ban (purge 1d)', value: 'ban' }
            )
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('booster')
        .setDescription('Enable or disable booster thank-you rewards.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Announcement channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addRoleOption((opt) => opt.setName('role').setDescription('Optional bonus role for boosters.'))
        .addStringOption((opt) => opt.setName('message').setDescription('Template: {user} {server}'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('birthday')
        .setDescription('Enable or disable daily birthday wishes.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Birthday channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('weekly')
        .setDescription('Enable or disable Weekly Recap & Member of the Week role.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Recap channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addRoleOption((opt) => opt.setName('role').setDescription('Optional Member of the Week role.'))
    )
    .addSubcommand((sub) => sub.setName('weekly-run').setDescription('Post Weekly Recap immediately and reset weekly counters.'))
    .addSubcommand((sub) =>
      sub
        .setName('voicexp-toggle')
        .setDescription('Toggle Voice XP (+10 XP every 5m in active VC with >=2 humans).')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('music-channel')
        .setDescription('Enable or disable the dedicated #music-request channel.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Music request channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('report-channel')
        .setDescription('Set or clear the channel for /report submissions (omit channel to clear).')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Staff report channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('confess')
        .setDescription('Enable or disable anonymous /confess submissions.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Confessions channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('qotd')
        .setDescription('Enable or disable daily Question of the Day (09:00 WIB).')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('QOTD channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addBooleanOption((opt) => opt.setName('run_now').setDescription('Post today\'s question immediately.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('wordchain')
        .setDescription('Enable or disable Word Chain game in a channel.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Word Chain channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('anniversary')
        .setDescription('Enable or disable daily member join anniversary wishes.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Anniversary channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('xp-bonuses')
        .setDescription('Toggle opt-in Weekend 2x XP and GG Rewards (+10 XP).')
        .addBooleanOption((opt) => opt.setName('weekend_double').setDescription('2x XP on Sat/Sun (WIB).'))
        .addBooleanOption((opt) => opt.setName('gg_rewards').setDescription('+10 XP on gg/ggwp (5m cooldown).'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('levelup-channel')
        .setDescription('Set a dedicated channel for level-up cards (disable to post in current channel).')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('Enable dedicated level-up channel.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Target text channel for level-up cards.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('holidays')
        .setDescription('Enable or disable automatic Indonesian national & religious holiday greetings.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('Enable automatic holiday announcements.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Target text channel for holiday greetings.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        .addBooleanOption((opt) => opt.setName('ping_everyone').setDescription('Optionally ping @everyone on holiday announcements (default: off).'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('holidays-upcoming')
        .setDescription('Preview upcoming Indonesian holidays scheduled for auto-greeting.')
    )
    .addSubcommand((sub) =>
      sub
        .setName('holidays-preview')
        .setDescription('Privately preview how a holiday greeting card looks (no ping sent).')
        .addStringOption((opt) =>
          opt
            .setName('holiday')
            .setDescription('Specific holiday to preview (defaults to next upcoming).')
            .addChoices(
              { name: 'Tahun Baru Masehi', value: 'new_year' },
              { name: 'Tahun Baru Imlek', value: 'imlek' },
              { name: 'Hari Suci Nyepi', value: 'nyepi' },
              { name: 'Hari Raya Idul Fitri', value: 'idul_fitri' },
              { name: 'Hari Raya Paskah', value: 'easter' },
              { name: 'Hari Raya Idul Adha', value: 'idul_adha' },
              { name: 'Hari Raya Waisak', value: 'waisak' },
              { name: 'HUT Kemerdekaan RI', value: 'independence' },
              { name: 'Hari Raya Natal', value: 'christmas' }
            )
        )
    ),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** permission.', flags: EPHEMERAL });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;
    const ch = interaction.options.getChannel('channel');
    const botMember = interaction.guild.members.me;

    if (sub === 'suggest') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        if (!ch) {
          await interaction.reply({ content: 'Provide a `channel` when enabling Suggestions.', flags: EPHEMERAL });
          return;
        }
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        await setSuggestChannel(guildId, ch.id);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Suggestion Box enabled in ${ch}.`, flags: EPHEMERAL });
      } else {
        await setSuggestChannel(guildId, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Suggestion Box disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'counting') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        if (!ch) {
          await interaction.reply({ content: 'Provide a `channel` when enabling Counting.', flags: EPHEMERAL });
          return;
        }
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        await setCountingChannel(guildId, ch.id);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Counting Game enabled in ${ch}. Start with \`1\`.`, flags: EPHEMERAL });
      } else {
        await setCountingChannel(guildId, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Counting Game disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'warn-escalation-set') {
      const timeoutAt = interaction.options.getInteger('timeout_at', true);
      const timeoutMin = interaction.options.getInteger('timeout_min') || 60;
      const kickAt = interaction.options.getInteger('kick_at') ?? 0;
      const saved = await setWarnEscalation(guildId, timeoutAt, timeoutMin, kickAt);
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: `Warning escalation: timeout at \`${saved.warn_timeout_threshold || 'off'}\` (\`${saved.warn_timeout_minutes}m\`) · kick at \`${saved.warn_kick_threshold || 'off'}\`.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'honeypot') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        if (!ch) {
          await interaction.reply({ content: 'Provide a `channel` when enabling Honeypot.', flags: EPHEMERAL });
          return;
        }
        const err = missingChannelPerms(ch, botMember, true);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        const action = interaction.options.getString('action') || 'timeout';
        await setHoneypotConfig(guildId, ch.id, action);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Honeypot trap set to ${ch} (action: \`${action}\`).`, flags: EPHEMERAL });
      } else {
        await setHoneypotConfig(guildId, null, 'timeout');
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Honeypot disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'booster') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        if (!ch) {
          await interaction.reply({ content: 'Provide a `channel` when enabling Booster rewards.', flags: EPHEMERAL });
          return;
        }
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        const role = interaction.options.getRole('role');
        if (role && roleBlocked(role, guildId, botMember)) {
          await interaction.reply({ content: `Cannot manage ${role} (managed or above bot role).`, flags: EPHEMERAL });
          return;
        }
        const msg = interaction.options.getString('message');
        await setBoosterConfig(guildId, ch.id, role ? role.id : null, msg || null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Booster rewards set in ${ch}${role ? ` (role ${role})` : ''}.`, flags: EPHEMERAL });
      } else {
        await setBoosterConfig(guildId, null, null, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Booster rewards disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'birthday') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        if (!ch) {
          await interaction.reply({ content: 'Provide a `channel` when enabling Birthdays.', flags: EPHEMERAL });
          return;
        }
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        await setBirthdayChannel(guildId, ch.id);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Birthday wishes enabled in ${ch}.`, flags: EPHEMERAL });
      } else {
        await setBirthdayChannel(guildId, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Birthday wishes disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'weekly') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        if (!ch) {
          await interaction.reply({ content: 'Provide a `channel` when enabling Weekly Recap.', flags: EPHEMERAL });
          return;
        }
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        const role = interaction.options.getRole('role');
        if (role && roleBlocked(role, guildId, botMember)) {
          await interaction.reply({ content: `Cannot manage ${role} (managed or above bot role).`, flags: EPHEMERAL });
          return;
        }
        await setWeeklyRecapConfig(guildId, ch.id, role ? role.id : null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Weekly Recap set in ${ch}${role ? ` (role ${role})` : ''}.`, flags: EPHEMERAL });
      } else {
        await setWeeklyRecapConfig(guildId, null, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Weekly Recap disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'weekly-run') {
      await interaction.deferReply({ flags: EPHEMERAL });
      const settings = await getGuildSettings(guildId);
      if (!settings?.weekly_channel_id) {
        await interaction.editReply({ content: 'Configure `/modules weekly enabled:true` first.' });
        return;
      }
      const posted = await runWeeklyRecapForGuild(interaction.client, guildId, settings);
      await interaction.editReply({
        content: posted ? 'Weekly Recap posted and counters reset.' : 'No weekly activity recorded yet.',
      });
      return;
    }

    if (sub === 'voicexp-toggle') {
      const enabled = interaction.options.getBoolean('enabled', true);
      await setVoiceXpEnabled(guildId, enabled);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Voice XP **${enabled ? 'enabled' : 'disabled'}**.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'music-channel') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (!enabled) {
        await setMusicRequestChannel(guildId, null, null);
        unbindPersistentCard(guildId);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Dedicated `#music-request` channel disabled.', flags: EPHEMERAL });
        return;
      }
      if (!ch) {
        await interaction.reply({ content: 'Provide a `channel` when enabling `#music-request`.', flags: EPHEMERAL });
        return;
      }
      const err = missingChannelPerms(ch, botMember, true);
      if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
      await interaction.deferReply({ flags: EPHEMERAL });
      const queue = getQueue(guildId);
      const initialPayload = queue?.current
        ? buildLiveNowPlayingPayload({ queue, guild: interaction.guild, paused: queue.player?.state?.status === 'paused' })
        : buildRequestChannelIdlePayload(queue?.history);
      const cardMsg = await ch.send(initialPayload).catch(() => null);
      if (!cardMsg) {
        await interaction.editReply({ content: `Failed to post player card in ${ch}.` });
        return;
      }
      await setMusicRequestChannel(guildId, ch.id, cardMsg.id);
      if (queue) bindPersistentCard(guildId, cardMsg);
      invalidateChatterCache(guildId);
      await interaction.editReply({ content: `Dedicated music channel enabled in ${ch}.` });
      return;
    }

    if (sub === 'report-channel') {
      if (ch) {
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        await setReportChannel(guildId, ch.id);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Member reports routed to ${ch}.`, flags: EPHEMERAL });
      } else {
        await setReportChannel(guildId, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Member reports disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'confess') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        if (!ch) { await interaction.reply({ content: 'Provide a `channel` when enabling confessions.', flags: EPHEMERAL }); return; }
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        await setConfessChannel(guildId, ch.id);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Anonymous confessions enabled in ${ch}.`, flags: EPHEMERAL });
      } else {
        await setConfessChannel(guildId, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Anonymous confessions disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'qotd') {
      const enabled = interaction.options.getBoolean('enabled', true);
      const runNow = Boolean(interaction.options.getBoolean('run_now'));
      if (enabled) {
        if (!ch) { await interaction.reply({ content: 'Provide a `channel` when enabling QOTD.', flags: EPHEMERAL }); return; }
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        await setQotdChannel(guildId, ch.id);
        invalidateChatterCache(guildId);
        if (runNow) {
          await interaction.deferReply({ flags: EPHEMERAL });
          await postQotdForGuild(interaction.client, guildId, ch.id, getWibDateKey());
          await interaction.editReply({ content: `QOTD enabled in ${ch} and today's question posted.` });
          return;
        }
        await interaction.reply({ content: `QOTD enabled in ${ch} (09:00 WIB).`, flags: EPHEMERAL });
      } else {
        await setQotdChannel(guildId, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'QOTD disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'wordchain') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        if (!ch) { await interaction.reply({ content: 'Provide a `channel` when enabling Word Chain.', flags: EPHEMERAL }); return; }
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        await setWordchainChannel(guildId, ch.id);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Word Chain enabled in ${ch}.`, flags: EPHEMERAL });
      } else {
        await setWordchainChannel(guildId, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Word Chain disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'anniversary') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        if (!ch) { await interaction.reply({ content: 'Provide a `channel` when enabling anniversaries.', flags: EPHEMERAL }); return; }
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        await setAnniversaryChannel(guildId, ch.id);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Member anniversaries enabled in ${ch} (09:00 WIB).`, flags: EPHEMERAL });
      } else {
        await setAnniversaryChannel(guildId, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Member anniversaries disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'xp-bonuses') {
      const weekendDoubleXp = interaction.options.getBoolean('weekend_double');
      const ggRewardsEnabled = interaction.options.getBoolean('gg_rewards');
      const saved = await setXpBonuses(guildId, {
        weekendDoubleXp: weekendDoubleXp === null ? undefined : weekendDoubleXp,
        ggRewardsEnabled: ggRewardsEnabled === null ? undefined : ggRewardsEnabled,
      });
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: `**Weekend 2x XP:** ${saved.weekend_double_xp ? '`ON`' : '`OFF`'} · **GG Rewards:** ${saved.gg_rewards_enabled ? '`ON`' : '`OFF`'}`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'levelup-channel') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        if (!ch) { await interaction.reply({ content: 'Provide a `channel` when enabling a dedicated level-up channel.', flags: EPHEMERAL }); return; }
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        await setLevelUpChannel(guildId, ch.id);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Level-up cards will now be sent to ${ch}.`, flags: EPHEMERAL });
      } else {
        await setLevelUpChannel(guildId, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Level-up cards reset to post in the current channel.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'holidays') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        if (!ch) { await interaction.reply({ content: 'Provide a `channel` when enabling holiday greetings.', flags: EPHEMERAL }); return; }
        const err = missingChannelPerms(ch, botMember);
        if (err) { await interaction.reply({ content: err, flags: EPHEMERAL }); return; }
        const pingEveryone = interaction.options.getBoolean('ping_everyone');
        const saved = await setHolidayChannel(guildId, ch.id, pingEveryone === null ? undefined : pingEveryone);
        invalidateChatterCache(guildId);
        const pingActive = Boolean(saved?.holiday_ping_everyone ?? (pingEveryone === true));
        const missingPingPerm = pingActive && botMember && !ch.permissionsFor(botMember)?.has(PermissionFlagsBits.MentionEveryone);
        const warnNote = missingPingPerm
          ? `\n⚠️ Bot currently lacks **Mention Everyone** permission in ${ch}, so \`@everyone\` will be skipped until granted.`
          : '';
        await interaction.reply({
          content: `Indonesian holiday greetings will be posted automatically in ${ch} (\`@everyone\`: ${pingActive ? '**ON**' : '**OFF**'}).${warnNote}`,
          flags: EPHEMERAL,
        });
      } else {
        await setHolidayChannel(guildId, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'Automatic holiday greetings disabled.', flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'holidays-upcoming') {
      const todayKey = getWibDateKey();
      const upcoming = getUpcomingHolidays(todayKey, 8);
      const lines = upcoming.map((h) => {
        const ts = Math.floor(Date.parse(`${h.dateKey}T${String(h.postHourWib).padStart(2, '0')}:00:00+07:00`) / 1000);
        return `${h.emoji} **${h.name}** — \`${h.dateKey}\` (<t:${ts}:R>)`;
      });
      const container = buildContainer({
        color: COLORS.GOLD,
        header: '## Upcoming Indonesian Holidays',
        sections: [lines.join('\n') || 'No holidays scheduled.'],
        footer: 'Islamic & Lunar dates (2028+) are astronomical estimates pending SKB 3 Menteri',
      });
      await interaction.reply(v2Payload({ container, ephemeral: true }));
      return;
    }

    if (sub === 'holidays-preview') {
      const todayKey = getWibDateKey();
      const requestedId = interaction.options.getString('holiday');
      let target = null;
      if (requestedId) {
        const year = Number.parseInt(todayKey.slice(0, 4), 10) || 2027;
        const combined = [...getHolidaysForYear(year), ...getHolidaysForYear(year + 1)];
        target =
          combined.find((h) => h.id === requestedId && h.dateKey >= todayKey) ||
          combined.find((h) => h.id === requestedId) ||
          null;
      } else {
        target = getUpcomingHolidays(todayKey, 1)[0] || null;
      }
      if (!target) {
        await interaction.reply({ content: 'Holiday not found in schedule.', flags: EPHEMERAL });
        return;
      }
      const card = buildHolidayCard(target, interaction.guild.name, { pingEveryone: false });
      await interaction.reply({
        ...card,
        flags: EPHEMERAL_V2,
        allowedMentions: { parse: [] },
      });
      return;
    }

    await interaction.deferReply({ flags: EPHEMERAL });
    const s = await getGuildSettings(guildId);
    const fmt = (id) => (id ? `<#${id}>` : '`OFF`');
    const boost = getActiveXpBoost(s);
    const boostLine = boost.active
      ? `\`${boost.multiplier}x\`${boost.label ? ` (${boost.label})` : ''} · ends <t:${Math.floor(boost.expiresAt.getTime() / 1000)}:R>`
      : '`OFF`';
    const container = buildContainer({
      color: COLORS.BRAND,
      header: '## Optional Modules',
      sections: [
        `**Suggestions:** ${fmt(s?.suggest_channel_id)}\n**Counting:** ${fmt(s?.counting_channel_id)}\n**Word Chain:** ${fmt(s?.wordchain_channel_id)}\n**Honeypot:** ${s?.honeypot_channel_id ? `<#${s.honeypot_channel_id}> (\`${s.honeypot_action}\`)` : '`OFF`'}`,
        `**Warn Escalation:** timeout \`${s?.warn_timeout_threshold || 'OFF'}\` · kick \`${s?.warn_kick_threshold || 'OFF'}\`\n**Report Channel:** ${fmt(s?.report_channel_id)}\n**Confessions:** ${fmt(s?.confess_channel_id)}\n**QOTD:** ${fmt(s?.qotd_channel_id)}`,
        `**Booster Rewards:** ${fmt(s?.booster_channel_id)}\n**Birthdays:** ${fmt(s?.birthday_channel_id)}\n**Anniversaries:** ${fmt(s?.anniversary_channel_id)}\n**Weekly Recap:** ${fmt(s?.weekly_channel_id)}`,
        `**Voice XP:** ${s?.voice_xp_enabled ? '`ON`' : '`OFF`'}\n**Weekend 2x XP:** ${s?.weekend_double_xp ? '`ON`' : '`OFF`'}\n**XP Boost Event:** ${boostLine}\n**GG Rewards:** ${s?.gg_rewards_enabled ? '`ON`' : '`OFF`'}\n**Level-Up Channel:** ${s?.level_up_channel_id ? `<#${s.level_up_channel_id}>` : '`Current Channel`'}\n**Indonesian Holidays:** ${s?.holiday_channel_id ? `<#${s.holiday_channel_id}> (${s.holiday_ping_everyone ? '`@everyone ON`' : '`no ping`'})` : '`OFF`'}\n**Music Channel:** ${fmt(s?.music_channel_id)}`,
      ],
      footer: 'All modules default to Off until configured',
    });
    await interaction.editReply(v2Payload({ container, ephemeral: true }));
  },
};
