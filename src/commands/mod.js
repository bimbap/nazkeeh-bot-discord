'use strict';

const {
  ChannelType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  parseEmoji,
} = require('discord.js');
const {
  addWarning,
  adjustUserXp,
  clearWarnings,
  clearXpBoost,
  createTempBan,
  getWarningCount,
  getWarnings,
  resetUserDaily,
  setUserXp,
  setXpBoost,
} = require('../db/repository');
const { logModAction } = require('../features/auditLog');
const { sendLevelUpAnnouncement, syncMemberLevelRoles } = require('../features/leveling');
const { getCachedGuildSettings, invalidateChatterCache } = require('../social/cache');
const { checkModHierarchy } = require('../utils/permissions');
const { buildNukeConfirmPayload, validateNukeTarget } = require('../features/channelNuke');
const { parseDurationMs } = require('../utils/format');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

function requirePerm(interaction, flag, label) {
  if (!interaction.memberPermissions?.has(flag)) {
    return `You need **${label}** permission to use this subcommand.`;
  }
  return null;
}

function parseHexColor(rawColor, fallback = COLORS.BRAND) {
  if (!rawColor) return fallback;
  return /^#?[0-9a-fA-F]{6}$/.test(rawColor.trim())
    ? Number.parseInt(rawColor.trim().replace('#', ''), 16)
    : fallback;
}

function isGuildOwner(interaction) {
  return interaction.guild?.ownerId === interaction.user.id;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('mod')
    .setDescription('Moderation, XP, voice, channel & server tools.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addSubcommandGroup((group) =>
      group
        .setName('member')
        .setDescription('Member moderation actions & staff info.')
        .addSubcommand((sub) =>
          sub
            .setName('timeout')
            .setDescription('Temporarily mute a member.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member.').setRequired(true))
            .addIntegerOption((opt) => opt.setName('minutes').setDescription('Duration (1-40320 min).').setMinValue(1).setMaxValue(40320).setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('untimeout')
            .setDescription('Remove an active timeout from a member.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member.').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('kick')
            .setDescription('Kick a member from the server.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member.').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('ban')
            .setDescription('Ban a member from the server.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member.').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
            .addIntegerOption((opt) => opt.setName('delete_days').setDescription('Delete message history (0-7 days).').setMinValue(0).setMaxValue(7))
        )
        .addSubcommand((sub) =>
          sub
            .setName('unban')
            .setDescription('Unban a user by their Discord ID.')
            .addStringOption((opt) => opt.setName('user_id').setDescription('User ID to unban.').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('softban')
            .setDescription('Ban and immediately unban to purge recent spam messages.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member.').setRequired(true))
            .addIntegerOption((opt) => opt.setName('delete_days').setDescription('Days to purge (1-7, default 1).').setMinValue(1).setMaxValue(7))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('tempban')
            .setDescription('Temporarily ban a member with automatic unban.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member.').setRequired(true))
            .addStringOption((opt) => opt.setName('duration').setDescription('Duration (e.g. 1h, 1d, 7d; min 5m).').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
            .addIntegerOption((opt) => opt.setName('delete_days').setDescription('Delete message history (0-7 days).').setMinValue(0).setMaxValue(7))
        )
        .addSubcommand((sub) =>
          sub
            .setName('nick')
            .setDescription('Change or reset a member nickname.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member.').setRequired(true))
            .addStringOption((opt) => opt.setName('nickname').setDescription('New nickname (leave blank to reset).').setMaxLength(32))
        )
        .addSubcommand((sub) =>
          sub
            .setName('role')
            .setDescription('Add or remove a role from a member.')
            .addStringOption((opt) =>
              opt
                .setName('action')
                .setDescription('Add or remove role.')
                .setRequired(true)
                .addChoices(
                  { name: 'Add role', value: 'add' },
                  { name: 'Remove role', value: 'remove' }
                )
            )
            .addUserOption((opt) => opt.setName('target').setDescription('Target member.').setRequired(true))
            .addRoleOption((opt) => opt.setName('role').setDescription('Role to toggle.').setRequired(true))
        )
        .addSubcommand((sub) =>
          sub
            .setName('moderations')
            .setDescription('List active timed-out members and remaining duration.')
        )
        .addSubcommand((sub) =>
          sub
            .setName('listmods')
            .setDescription('List server staff with Administrator or Moderate Members.')
        )
    )
    .addSubcommandGroup((group) =>
      group
        .setName('warn')
        .setDescription('Manage member warnings.')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Issue a warning to a member.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member to warn.').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.').setRequired(true))
        )
        .addSubcommand((sub) =>
          sub
            .setName('list')
            .setDescription('View warnings for a member.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member to inspect.').setRequired(true))
        )
        .addSubcommand((sub) =>
          sub
            .setName('clear')
            .setDescription('Clear all warnings for a member.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member to clear.').setRequired(true))
        )
    )
    .addSubcommandGroup((group) =>
      group
        .setName('channel')
        .setDescription('Channel purge, nuke, slowmode & lock tools.')
        .addSubcommand((sub) =>
          sub
            .setName('purge')
            .setDescription('Bulk delete recent messages (<14 days old).')
            .addIntegerOption((opt) => opt.setName('amount').setDescription('Count (1-100).').setMinValue(1).setMaxValue(100).setRequired(true))
            .addUserOption((opt) => opt.setName('user').setDescription('Filter by user.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('nuke')
            .setDescription('Wipe all chat history by recreating a channel with identical permissions.')
            .addChannelOption((opt) =>
              opt
                .setName('channel')
                .setDescription('Channel to nuke (default: current channel).')
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum)
            )
            .addStringOption((opt) => opt.setName('reason').setDescription('Optional reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('slowmode')
            .setDescription('Set channel slowmode delay (0 disables slowmode).')
            .addIntegerOption((opt) => opt.setName('seconds').setDescription('Delay in seconds (0-21600).').setMinValue(0).setMaxValue(21600).setRequired(true))
            .addChannelOption((opt) => opt.setName('channel').setDescription('Target channel (defaults to current).').addChannelTypes(ChannelType.GuildText))
        )
        .addSubcommand((sub) =>
          sub
            .setName('lock')
            .setDescription('Lock a channel so @everyone cannot send messages.')
            .addChannelOption((opt) => opt.setName('channel').setDescription('Target channel (defaults to current).').addChannelTypes(ChannelType.GuildText))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason shown in lock notice.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('unlock')
            .setDescription('Unlock a previously locked channel.')
            .addChannelOption((opt) => opt.setName('channel').setDescription('Target channel (defaults to current).').addChannelTypes(ChannelType.GuildText))
            .addStringOption((opt) => opt.setName('reason').setDescription('Optional reason.'))
        )
    )
    .addSubcommandGroup((group) =>
      group
        .setName('voice')
        .setDescription('Voice channel moderation.')
        .addSubcommand((sub) =>
          sub
            .setName('move')
            .setDescription('Move a member to another voice channel.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member in voice.').setRequired(true))
            .addChannelOption((opt) => opt.setName('channel').setDescription('Destination VC.').addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice).setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('mute')
            .setDescription('Server-mute a member in voice.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member in voice.').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('unmute')
            .setDescription('Remove server-mute from a member in voice.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member in voice.').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('deafen')
            .setDescription('Server-deafen a member in voice.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member in voice.').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('undeafen')
            .setDescription('Remove server-deafen from a member in voice.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member in voice.').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('kick')
            .setDescription('Disconnect a member from voice.')
            .addUserOption((opt) => opt.setName('target').setDescription('Member in voice.').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Reason.'))
        )
    )
    .addSubcommandGroup((group) =>
      group
        .setName('xp')
        .setDescription('Adjust, set, or reset member XP.')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Add XP to a member.')
            .addUserOption((opt) => opt.setName('target').setDescription('Target member.').setRequired(true))
            .addIntegerOption((opt) => opt.setName('amount').setDescription('XP to add (1-1,000,000).').setMinValue(1).setMaxValue(1_000_000).setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Optional reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('remove')
            .setDescription('Subtract XP from a member.')
            .addUserOption((opt) => opt.setName('target').setDescription('Target member.').setRequired(true))
            .addIntegerOption((opt) => opt.setName('amount').setDescription('XP to remove (1-1,000,000).').setMinValue(1).setMaxValue(1_000_000).setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Optional reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('set')
            .setDescription('Set a member XP to an exact value.')
            .addUserOption((opt) => opt.setName('target').setDescription('Target member.').setRequired(true))
            .addIntegerOption((opt) => opt.setName('amount').setDescription('Exact XP (0-10,000,000).').setMinValue(0).setMaxValue(10_000_000).setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Optional reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('reset')
            .setDescription('Reset a member XP and level to 0.')
            .addUserOption((opt) => opt.setName('target').setDescription('Target member.').setRequired(true))
            .addStringOption((opt) => opt.setName('reason').setDescription('Optional reason.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('boost')
            .setDescription('Start a timed server-wide XP boost event.')
            .addNumberOption((opt) => opt.setName('multiplier').setDescription('XP multiplier (1.5-5x).').setMinValue(1.5).setMaxValue(5).setRequired(true))
            .addStringOption((opt) => opt.setName('duration').setDescription('Duration (e.g. 1h, 2h, 1d; min 5m, max 7d).').setRequired(true))
            .addStringOption((opt) => opt.setName('label').setDescription('Optional event name (e.g. Weekend Push).').setMaxLength(80))
            .addChannelOption((opt) => opt.setName('announce').setDescription('Optional channel to announce the event.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        )
        .addSubcommand((sub) =>
          sub
            .setName('boost-stop')
            .setDescription('Stop the active server-wide XP boost event.')
        )
        .addSubcommand((sub) =>
          sub
            .setName('daily-reset')
            .setDescription('Reset a specific member daily claim cooldown (and optionally streak).')
            .addUserOption((opt) => opt.setName('target').setDescription('Target member.').setRequired(true))
            .addBooleanOption((opt) => opt.setName('reset_streak').setDescription('Also reset daily streak to 0 (default false).'))
            .addStringOption((opt) => opt.setName('reason').setDescription('Optional reason.'))
        )
    )
    .addSubcommandGroup((group) =>
      group
        .setName('server')
        .setDescription('Announcements, cards, bot messages & emojis.')
        .addSubcommand((sub) =>
          sub
            .setName('announce')
            .setDescription('Send a structured announcement card with optional role/everyone ping.')
            .addChannelOption((opt) => opt.setName('channel').setDescription('Target channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
            .addStringOption((opt) => opt.setName('title').setDescription('Announcement title.').setRequired(true))
            .addStringOption((opt) => opt.setName('message').setDescription('Announcement body.').setRequired(true))
            .addRoleOption((opt) => opt.setName('ping_role').setDescription('Optional role to mention.'))
            .addBooleanOption((opt) => opt.setName('ping_everyone').setDescription('Mention @everyone (requires Mention Everyone).'))
            .addStringOption((opt) => opt.setName('color').setDescription('Hex color (e.g. #5865F2).'))
            .addStringOption((opt) => opt.setName('image_url').setDescription('Optional banner/image URL.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('broadcast')
            .setDescription('Broadcast one announcement card to up to 3 channels at once.')
            .addStringOption((opt) => opt.setName('title').setDescription('Broadcast title.').setRequired(true))
            .addStringOption((opt) => opt.setName('message').setDescription('Broadcast body.').setRequired(true))
            .addChannelOption((opt) => opt.setName('channel1').setDescription('Primary channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
            .addChannelOption((opt) => opt.setName('channel2').setDescription('Second channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
            .addChannelOption((opt) => opt.setName('channel3').setDescription('Third channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
            .addStringOption((opt) => opt.setName('color').setDescription('Hex color (e.g. #5865F2).'))
            .addStringOption((opt) => opt.setName('image_url').setDescription('Optional image URL.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('say')
            .setDescription('Send a plain message as the bot.')
            .addStringOption((opt) => opt.setName('message').setDescription('Text to send.').setRequired(true))
            .addChannelOption((opt) => opt.setName('channel').setDescription('Target channel (defaults to current).').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
        )
        .addSubcommand((sub) =>
          sub
            .setName('embed')
            .setDescription('Send a clean Components V2 announcement card to a channel.')
            .addChannelOption((opt) => opt.setName('channel').setDescription('Target channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
            .addStringOption((opt) => opt.setName('title').setDescription('Card title.').setRequired(true))
            .addStringOption((opt) => opt.setName('description').setDescription('Card body text.').setRequired(true))
            .addStringOption((opt) => opt.setName('color').setDescription('Hex color (e.g. #5865F2).'))
            .addStringOption((opt) => opt.setName('footer').setDescription('Optional footer text.'))
            .addStringOption((opt) => opt.setName('image_url').setDescription('Optional image URL.'))
        )
        .addSubcommand((sub) =>
          sub
            .setName('addemoji')
            .setDescription('Copy a custom emoji from another server.')
            .addStringOption((opt) => opt.setName('emoji').setDescription('Custom emoji.').setRequired(true))
            .addStringOption((opt) => opt.setName('name').setDescription('Optional name.'))
        )
    ),

  async execute(interaction) {
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();

    // --- GROUP: XP ---
    if (group === 'xp') {
      const canXp =
        interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) ||
        interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
      if (!canXp) {
        await interaction.reply({ content: 'You need **Moderate Members** or **Manage Server** permission to adjust XP.', flags: EPHEMERAL });
        return;
      }
      if (sub === 'boost') {
        const multiplier = interaction.options.getNumber('multiplier', true);
        const durationRaw = interaction.options.getString('duration', true);
        const durationMs = parseDurationMs(durationRaw);
        const minMs = 5 * 60_000;
        const maxMs = 7 * 24 * 60 * 60_000;
        if (!durationMs || durationMs < minMs || durationMs > maxMs) {
          await interaction.reply({ content: 'Duration must be between `5m` and `7d` (e.g. `2h`, `1d`).', flags: EPHEMERAL });
          return;
        }
        const label = interaction.options.getString('label')?.trim() || null;
        const announceCh = interaction.options.getChannel('announce');
        const expiresAt = new Date(Date.now() + durationMs);
        await setXpBoost(interaction.guildId, { multiplier, expiresAt, label });
        invalidateChatterCache(interaction.guildId);
        const expTs = Math.floor(expiresAt.getTime() / 1000);
        const eventLine = `**Multiplier:** \`${multiplier}x\`${label ? `\n**Event:** ${label}` : ''}\n**Ends:** <t:${expTs}:F> (<t:${expTs}:R>)`;
        const container = buildContainer({
          color: COLORS.GOLD,
          header: '## XP Boost Event Active',
          sections: [eventLine],
          footer: `Started by ${interaction.user.tag}`,
        });
        await interaction.reply(v2Payload({ container }));
        if (announceCh && announceCh.isTextBased()) {
          await announceCh.send({ ...v2Payload({ container }), allowedMentions: { parse: [] } }).catch(() => {});
        }
        void logModAction(interaction.guild, {
          action: 'XP Boost Start',
          moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
          target: 'Server-wide',
          detail: `${multiplier}x · ends <t:${expTs}:R>${label ? ` (${label})` : ''}`,
          reason: label || 'Event XP boost',
          color: COLORS.GOLD,
        });
        return;
      }

      if (sub === 'boost-stop') {
        await clearXpBoost(interaction.guildId);
        invalidateChatterCache(interaction.guildId);
        const container = buildContainer({
          color: COLORS.WARNING,
          header: '## XP Boost Event Stopped',
          sections: ['Server XP multiplier has been reset back to normal (`1x`).'],
          footer: `Stopped by ${interaction.user.tag}`,
        });
        await interaction.reply(v2Payload({ container }));
        void logModAction(interaction.guild, {
          action: 'XP Boost Stop',
          moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
          target: 'Server-wide',
          detail: 'Reset to 1x',
          reason: 'Moderator stopped XP boost event',
          color: COLORS.WARNING,
        });
        return;
      }

      if (sub === 'daily-reset') {
        const target = interaction.options.getUser('target', true);
        if (target.bot) {
          await interaction.reply({ content: 'Cannot reset daily for bot accounts.', flags: EPHEMERAL });
          return;
        }
        const resetStreak = interaction.options.getBoolean('reset_streak') || false;
        const reason = interaction.options.getString('reason') || 'Moderator daily reset';
        const res = await resetUserDaily(interaction.guildId, target.id, { resetStreak });
        const streakLine = resetStreak
          ? `\`${res.prevStreak}d\` → \`0d\` (streak reset)`
          : `\`${res.prevStreak}d\` preserved`;
        const container = buildContainer({
          color: COLORS.BRAND,
          header: '## Daily Reset',
          sections: [
            `**Member:** ${target} (\`${target.id}\`)\n**Cooldown:** Cleared (can claim now)\n**Streak:** ${streakLine}\n**Reason:** ${reason}`,
          ],
          footer: `By ${interaction.user.tag}`,
        });
        await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
        void logModAction(interaction.guild, {
          action: 'Daily Reset',
          moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
          target: `${target.tag} (\`${target.id}\`)`,
          detail: resetStreak ? `Cooldown cleared & streak ${res.prevStreak}d → 0d` : `Cooldown cleared (streak ${res.prevStreak}d kept)`,
          reason,
          color: COLORS.BRAND,
        });
        return;
      }

      const target = interaction.options.getUser('target', true);
      if (target.bot) {
        await interaction.reply({ content: 'Cannot adjust XP for bot accounts.', flags: EPHEMERAL });
        return;
      }
      const reason = interaction.options.getString('reason') || 'Moderator XP adjustment';
      const amount = sub === 'reset' ? 0 : interaction.options.getInteger('amount', true);

      let res;
      let actionLabel = 'XP Updated';
      let color = COLORS.BRAND;
      if (sub === 'add') {
        res = await adjustUserXp(interaction.guildId, target.id, amount);
        actionLabel = 'XP Add';
        color = COLORS.SUCCESS;
      } else if (sub === 'remove') {
        res = await adjustUserXp(interaction.guildId, target.id, -amount);
        actionLabel = 'XP Remove';
        color = COLORS.WARNING;
      } else if (sub === 'set') {
        res = await setUserXp(interaction.guildId, target.id, amount);
        actionLabel = 'XP Set';
      } else {
        res = await setUserXp(interaction.guildId, target.id, 0);
        actionLabel = 'XP Reset';
        color = COLORS.DANGER;
      }

      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      const { added: unlockedRoles, removed: removedRoles } = member
        ? await syncMemberLevelRoles(interaction.guild, member, res.level, {
          revokeAbove: sub !== 'add' || res.level < res.prevLevel,
          reason: `XP adjusted by ${interaction.user.tag}`,
        })
        : { added: [], removed: [] };

      if (res.level > res.prevLevel) {
        await sendLevelUpAnnouncement({
          guild: interaction.guild,
          user: target,
          member,
          level: res.level,
          fallbackChannel: interaction.channel,
          unlockedRoles,
        });
      }

      const sign = res.delta >= 0 ? `+${res.delta.toLocaleString()}` : res.delta.toLocaleString();
      const roleLine = [
        unlockedRoles.length > 0 ? `\n**Roles Unlocked:** ${unlockedRoles.join(', ')}` : '',
        removedRoles.length > 0 ? `\n**Roles Removed:** ${removedRoles.join(', ')}` : '',
      ].join('');
      const roleDetailParts = [];
      if (unlockedRoles.length > 0) roleDetailParts.push(`+${unlockedRoles.length} role`);
      if (removedRoles.length > 0) roleDetailParts.push(`-${removedRoles.length} role`);
      const roleDetail = roleDetailParts.length > 0 ? ` · ${roleDetailParts.join(', ')}` : '';
      const container = buildContainer({
        color,
        header: `## ${actionLabel}`,
        sections: [
          `**Member:** ${target} (\`${target.id}\`)\n**XP:** \`${res.prevXp.toLocaleString()}\` → \`${res.xp.toLocaleString()}\` (\`${sign}\`)\n**Level:** \`${res.prevLevel}\` → \`${res.level}\`${roleLine}\n**Reason:** ${reason}`,
        ],
        footer: `By ${interaction.user.tag}`,
      });
      await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
      void logModAction(interaction.guild, {
        action: actionLabel,
        moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
        target: `${target.tag} (\`${target.id}\`)`,
        detail: `${res.prevXp.toLocaleString()} → ${res.xp.toLocaleString()} XP (Lv ${res.prevLevel} → ${res.level})${roleDetail}`,
        reason,
        color,
      });
      return;
    }

    // --- GROUP: WARN ---
    if (group === 'warn') {
      const denied = requirePerm(interaction, PermissionFlagsBits.ModerateMembers, 'Moderate Members');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }

      if (sub === 'add') {
        const target = interaction.options.getUser('target', true);
        const reason = interaction.options.getString('reason', true);
        const targetMember = await interaction.guild.members.fetch(target.id).catch(() => null);
        const check = checkModHierarchy(interaction.member, target.id, targetMember, interaction.guild);
        if (!check.ok) {
          await interaction.reply({ content: check.reason, flags: EPHEMERAL });
          return;
        }
        const record = await addWarning(interaction.guildId, target.id, interaction.user.id, reason);
        const settings = await getCachedGuildSettings(interaction.guildId).catch(() => null);
        const warnTotal = await getWarningCount(interaction.guildId, target.id).catch(() => 0);
        let escalationNote = '';
        if (targetMember && settings) {
          if (settings.warn_kick_threshold > 0 && warnTotal >= settings.warn_kick_threshold && targetMember.kickable) {
            await targetMember.kick(`Warning threshold reached (${warnTotal})`).catch(() => {});
            escalationNote = `\n**Auto-Escalation** Kicked (${warnTotal} warnings)`;
          } else if (settings.warn_timeout_threshold > 0 && warnTotal >= settings.warn_timeout_threshold && targetMember.moderatable) {
            const mins = Math.max(5, Number(settings.warn_timeout_minutes) || 60);
            await targetMember.timeout(mins * 60_000, `Warning threshold reached (${warnTotal})`).catch(() => {});
            escalationNote = `\n**Auto-Escalation** Timed out \`${mins}m\` (${warnTotal} warnings)`;
          }
        }
        const container = buildContainer({
          color: COLORS.DANGER,
          header: `## Warning #${record.id}`,
          sections: [
            `**Member** ${target} (\`${target.id}\`)\n**Mod** ${interaction.user} · **Total** \`${warnTotal}\`${escalationNote}`,
            `**Reason** ${record.reason}`,
          ],
        });
        await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
        void logModAction(interaction.guild, {
          action: `Warn #${record.id}`,
          moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
          target: `${target.tag} (\`${target.id}\`)`,
          reason: record.reason,
          color: COLORS.DANGER,
        });
        return;
      }

      if (sub === 'list') {
        const target = interaction.options.getUser('target', true);
        const warnings = await getWarnings(interaction.guildId, target.id);
        if (warnings.length === 0) {
          await interaction.reply({ content: `**${target.tag}** has no warnings on record.`, flags: EPHEMERAL });
          return;
        }
        const lines = warnings.map((w) => {
          const ts = Math.floor(new Date(w.created_at).getTime() / 1000);
          return `**#${w.id}** (<t:${ts}:R>) by <@${w.moderator_id}>\n> ${w.reason}`;
        });
        const container = buildContainer({
          color: COLORS.WARNING,
          header: `## Warnings — ${target.tag} (${warnings.length})`,
          sections: [lines.join('\n\n').slice(0, 3800)],
          footer: `ID ${target.id}`,
        });
        await interaction.reply(v2Payload({ container, ephemeral: true }));
        return;
      }

      const target = interaction.options.getUser('target', true);
      const removed = await clearWarnings(interaction.guildId, target.id);
      await interaction.reply({ content: `Cleared **${removed}** warning(s) for **${target.tag}**.`, flags: EPHEMERAL });
      void logModAction(interaction.guild, {
        action: 'Warn Clear',
        moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
        target: `${target.tag} (\`${target.id}\`)`,
        detail: `${removed} cleared`,
        color: COLORS.SUCCESS,
      });
      return;
    }

    // --- GROUP: CHANNEL ---
    if (group === 'channel') {
      if (sub === 'purge') {
        const denied = requirePerm(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages');
        if (denied) {
          await interaction.reply({ content: denied, flags: EPHEMERAL });
          return;
        }
        const amount = interaction.options.getInteger('amount', true);
        const filterUser = interaction.options.getUser('user');
        await interaction.deferReply({ flags: EPHEMERAL });

        const fetched = await interaction.channel.messages.fetch({ limit: 100 });
        const cutoff = Date.now() - FOURTEEN_DAYS_MS;
        let candidates = fetched.filter((msg) => msg.createdTimestamp > cutoff);
        if (filterUser) candidates = candidates.filter((msg) => msg.author.id === filterUser.id);
        const toDelete = [...candidates.values()].slice(0, amount);
        if (toDelete.length === 0) {
          await interaction.editReply('No matching messages under 14 days old were found.');
          return;
        }
        const deleted = await interaction.channel.bulkDelete(toDelete, true);
        await interaction.editReply(`Deleted **${deleted.size}** message(s)${filterUser ? ` from **${filterUser.tag}**` : ''}.`);
        void logModAction(interaction.guild, {
          action: 'Purge',
          moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
          target: filterUser ? `${filterUser.tag} in ${interaction.channel}` : `${interaction.channel}`,
          detail: `${deleted.size} message(s)`,
          color: COLORS.WARNING,
        });
        return;
      }

      if (sub === 'nuke') {
        const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
        const reason = interaction.options.getString('reason') || 'Channel nuke';
        const check = validateNukeTarget(interaction.guild, targetChannel, interaction.member);
        if (!check.ok) {
          await interaction.reply({ content: check.error, flags: EPHEMERAL });
          return;
        }
        await interaction.reply(
          buildNukeConfirmPayload({
            guild: interaction.guild,
            channel: targetChannel,
            ownerId: interaction.user.id,
            reason,
            ephemeral: true,
          })
        );
        return;
      }

      if (sub === 'slowmode') {
        const denied = requirePerm(interaction, PermissionFlagsBits.ManageChannels, 'Manage Channels');
        if (denied) {
          await interaction.reply({ content: denied, flags: EPHEMERAL });
          return;
        }
        const seconds = interaction.options.getInteger('seconds', true);
        const channel = interaction.options.getChannel('channel') || interaction.channel;
        await channel.setRateLimitPerUser(seconds, `Updated by ${interaction.user.tag}`);
        await interaction.reply({
          content: seconds === 0
            ? `Slowmode disabled in ${channel}.`
            : `Slowmode set to \`${seconds}s\` in ${channel}.`,
        });
        void logModAction(interaction.guild, {
          action: 'Slowmode',
          moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
          target: `${channel}`,
          detail: `${seconds}s`,
          color: COLORS.WARNING,
        });
        return;
      }

      const denied = requirePerm(interaction, PermissionFlagsBits.ManageChannels, 'Manage Channels');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const channel = interaction.options.getChannel('channel') || interaction.channel;
      const reason = interaction.options.getString('reason') || (sub === 'lock' ? 'Locked by moderator.' : 'Unlocked by moderator.');
      const isLock = sub === 'lock';

      await channel.permissionOverwrites.edit(
        interaction.guild.roles.everyone,
        { SendMessages: isLock ? false : null },
        { reason }
      );
      const container = buildContainer({
        color: isLock ? COLORS.DANGER : COLORS.SUCCESS,
        header: isLock ? '## Channel Locked' : '## Channel Unlocked',
        sections: [`**Channel** ${channel} · **Mod** ${interaction.user}\n**Reason** ${reason}`],
      });
      await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
      void logModAction(interaction.guild, {
        action: isLock ? 'Channel Lock' : 'Channel Unlock',
        moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
        target: `${channel}`,
        reason,
        color: isLock ? COLORS.DANGER : COLORS.SUCCESS,
      });
      return;
    }

    // --- GROUP: VOICE ---
    if (group === 'voice') {
      const permMap = {
        mute: [PermissionFlagsBits.MuteMembers, 'Mute Members'],
        unmute: [PermissionFlagsBits.MuteMembers, 'Mute Members'],
        deafen: [PermissionFlagsBits.DeafenMembers, 'Deafen Members'],
        undeafen: [PermissionFlagsBits.DeafenMembers, 'Deafen Members'],
        kick: [PermissionFlagsBits.MoveMembers, 'Move Members'],
        move: [PermissionFlagsBits.MoveMembers, 'Move Members'],
      };
      const [permFlag, permLabel] = permMap[sub];
      const denied = requirePerm(interaction, permFlag, permLabel);
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const targetUser = interaction.options.getUser('target', true);
      const destChannel = interaction.options.getChannel('channel');
      const reason = interaction.options.getString('reason') || 'Voice moderation';
      const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      if (!member) {
        await interaction.reply({ content: 'Member not found in this server.', flags: EPHEMERAL });
        return;
      }
      const check = checkModHierarchy(interaction.member, targetUser.id, member, interaction.guild);
      if (!check.ok) {
        await interaction.reply({ content: check.reason, flags: EPHEMERAL });
        return;
      }
      if (!member.voice?.channelId) {
        await interaction.reply({ content: `**${targetUser.tag}** is not in a voice channel.`, flags: EPHEMERAL });
        return;
      }
      if (sub === 'move' && !destChannel) {
        await interaction.reply({ content: 'Specify a destination `channel` for Move.', flags: EPHEMERAL });
        return;
      }

      if (sub === 'mute') await member.voice.setMute(true, reason);
      else if (sub === 'unmute') await member.voice.setMute(false, reason);
      else if (sub === 'deafen') await member.voice.setDeaf(true, reason);
      else if (sub === 'undeafen') await member.voice.setDeaf(false, reason);
      else if (sub === 'kick') await member.voice.disconnect(reason);
      else if (sub === 'move') await member.voice.setChannel(destChannel, reason);

      const labelMap = {
        mute: `Server-muted **${targetUser.tag}**.`,
        unmute: `Server-unmuted **${targetUser.tag}**.`,
        deafen: `Server-deafened **${targetUser.tag}**.`,
        undeafen: `Server-undeafened **${targetUser.tag}**.`,
        kick: `Disconnected **${targetUser.tag}** from voice.`,
        move: `Moved **${targetUser.tag}** to ${destChannel}.`,
      };
      await interaction.reply({ content: labelMap[sub], flags: EPHEMERAL });
      void logModAction(interaction.guild, {
        action: `Voice · ${sub.charAt(0).toUpperCase() + sub.slice(1)}`,
        moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
        target: `${targetUser.tag} (\`${targetUser.id}\`)`,
        detail: sub === 'move' ? `To ${destChannel}` : undefined,
        reason,
        color: COLORS.WARNING,
      });
      return;
    }

    // --- GROUP: SERVER ---
    if (group === 'server') {
      if (sub === 'announce') {
        const denied = requirePerm(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages');
        if (denied) {
          await interaction.reply({ content: denied, flags: EPHEMERAL });
          return;
        }
        const pingEveryone = Boolean(interaction.options.getBoolean('ping_everyone'));
        if (pingEveryone) {
          const everyoneDenied = requirePerm(interaction, PermissionFlagsBits.MentionEveryone, 'Mention Everyone');
          if (everyoneDenied) {
            await interaction.reply({ content: everyoneDenied, flags: EPHEMERAL });
            return;
          }
        }
        const channel = interaction.options.getChannel('channel', true);
        const title = interaction.options.getString('title', true);
        const message = interaction.options.getString('message', true);
        const pingRole = interaction.options.getRole('ping_role');
        const color = parseHexColor(interaction.options.getString('color'), COLORS.BRAND);
        const imageUrl = interaction.options.getString('image_url') || undefined;

        const mentionTags = [];
        if (pingEveryone) mentionTags.push('@everyone');
        if (pingRole) mentionTags.push(`${pingRole}`);
        const mentionPrefix = mentionTags.length > 0 ? `${mentionTags.join(' ')}\n` : '';

        const container = buildContainer({
          color,
          header: `## ${title.slice(0, 200)}`,
          sections: [`${mentionPrefix}${message.slice(0, 3800)}`],
          mediaUrl: imageUrl,
          footer: `Announcement · ${interaction.user.tag}`,
        });
        await channel.send({
          ...v2Payload({ container }),
          allowedMentions: {
            parse: pingEveryone ? ['everyone'] : [],
            roles: pingRole ? [pingRole.id] : [],
          },
        });
        await interaction.reply({ content: `Announcement sent to ${channel}.`, flags: EPHEMERAL });
        return;
      }

      if (sub === 'broadcast') {
        const denied = requirePerm(interaction, PermissionFlagsBits.ManageGuild, 'Manage Server');
        if (denied) {
          await interaction.reply({ content: denied, flags: EPHEMERAL });
          return;
        }
        const title = interaction.options.getString('title', true);
        const message = interaction.options.getString('message', true);
        const color = parseHexColor(interaction.options.getString('color'), COLORS.BRAND);
        const imageUrl = interaction.options.getString('image_url') || undefined;
        const rawChannels = [
          interaction.options.getChannel('channel1', true),
          interaction.options.getChannel('channel2'),
          interaction.options.getChannel('channel3'),
        ].filter(Boolean);
        const uniqueChannels = [...new Map(rawChannels.map((ch) => [ch.id, ch])).values()];
        const container = buildContainer({
          color,
          header: `## ${title.slice(0, 200)}`,
          sections: [message.slice(0, 3800)],
          mediaUrl: imageUrl,
          footer: `Broadcast · ${interaction.user.tag}`,
        });
        await interaction.deferReply({ flags: EPHEMERAL });
        const sentTo = [];
        const failed = [];
        for (const ch of uniqueChannels) {
          try {
            await ch.send({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
            sentTo.push(`${ch}`);
          } catch {
            failed.push(`${ch}`);
          }
        }
        const summary = [
          `Broadcast sent to **${sentTo.length}/${uniqueChannels.length}** channel(s).`,
          sentTo.length > 0 ? `Delivered: ${sentTo.join(', ')}` : '',
          failed.length > 0 ? `Failed: ${failed.join(', ')}` : '',
        ].filter(Boolean).join('\n');
        await interaction.editReply(summary);
        return;
      }

      if (sub === 'say') {
        const denied = requirePerm(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages');
        if (denied) {
          await interaction.reply({ content: denied, flags: EPHEMERAL });
          return;
        }
        const message = interaction.options.getString('message', true).slice(0, 2000);
        const channel = interaction.options.getChannel('channel') || interaction.channel;
        const allowEveryone = Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.MentionEveryone));
        await channel.send({
          content: message,
          allowedMentions: {
            parse: allowEveryone ? ['everyone', 'roles', 'users'] : ['users'],
          },
        });
        await interaction.reply({ content: `Message sent to ${channel}.`, flags: EPHEMERAL });
        return;
      }

      if (sub === 'addemoji') {
        const denied = requirePerm(interaction, PermissionFlagsBits.ManageGuildExpressions, 'Manage Expressions');
        if (denied) {
          await interaction.reply({ content: denied, flags: EPHEMERAL });
          return;
        }
        const rawEmoji = interaction.options.getString('emoji', true);
        const customName = interaction.options.getString('name');
        const parsed = parseEmoji(rawEmoji);
        if (!parsed || !parsed.id) {
          await interaction.reply({ content: 'Provide a valid custom Discord emoji.', flags: EPHEMERAL });
          return;
        }
        const url = `https://cdn.discordapp.com/emojis/${parsed.id}.${parsed.animated ? 'gif' : 'png'}`;
        const name = (customName || parsed.name || 'emoji').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32);
        const created = await interaction.guild.emojis.create({ attachment: url, name });
        await interaction.reply({ content: `Added emoji ${created} (\`:${created.name}:\`).` });
        return;
      }

      const denied = requirePerm(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const channel = interaction.options.getChannel('channel', true);
      const title = interaction.options.getString('title', true);
      const description = interaction.options.getString('description', true);
      const colorInt = parseHexColor(interaction.options.getString('color'), COLORS.BRAND);
      const footer = interaction.options.getString('footer') || undefined;
      const imageUrl = interaction.options.getString('image_url') || undefined;
      const container = buildContainer({
        color: colorInt,
        header: `## ${title.slice(0, 200)}`,
        sections: [description.slice(0, 3800)],
        mediaUrl: imageUrl,
        footer,
      });
      await channel.send({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
      await interaction.reply({ content: `Card sent to ${channel}.`, flags: EPHEMERAL });
      return;
    }

    // --- GROUP: MEMBER ---
    if (sub === 'timeout' || sub === 'untimeout') {
      const denied = requirePerm(interaction, PermissionFlagsBits.ModerateMembers, 'Moderate Members');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const targetUser = interaction.options.getUser('target', true);
      const reason = interaction.options.getString('reason') || (sub === 'timeout' ? 'No reason provided.' : 'Timeout removed by moderator.');
      const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      const check = checkModHierarchy(interaction.member, targetUser.id, member, interaction.guild);
      if (!check.ok) {
        await interaction.reply({ content: check.reason, flags: EPHEMERAL });
        return;
      }
      if (!member || !member.moderatable) {
        await interaction.reply({ content: `Cannot ${sub} this member (not found or higher role).`, flags: EPHEMERAL });
        return;
      }
      if (sub === 'timeout') {
        const minutes = interaction.options.getInteger('minutes', true);
        await member.timeout(minutes * 60_000, reason);
        const container = buildContainer({
          color: COLORS.WARNING,
          header: '## Timeout Issued',
          sections: [`**Member** ${targetUser.tag} (\`${targetUser.id}\`)\n**Duration** \`${minutes}m\` · **Mod** ${interaction.user}`, `**Reason** ${reason}`],
        });
        await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
        void logModAction(interaction.guild, {
          action: 'Timeout',
          moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
          target: `${targetUser.tag} (\`${targetUser.id}\`)`,
          detail: `${minutes}m`,
          reason,
          color: COLORS.WARNING,
        });
      } else {
        await member.timeout(null, reason);
        const container = buildContainer({
          color: COLORS.SUCCESS,
          header: '## Timeout Removed',
          sections: [`**Member** ${targetUser.tag} (\`${targetUser.id}\`)\n**Mod** ${interaction.user}`, `**Reason** ${reason}`],
        });
        await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
        void logModAction(interaction.guild, {
          action: 'Untimeout',
          moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
          target: `${targetUser.tag} (\`${targetUser.id}\`)`,
          reason,
          color: COLORS.SUCCESS,
        });
      }
      return;
    }

    if (sub === 'kick') {
      const denied = requirePerm(interaction, PermissionFlagsBits.KickMembers, 'Kick Members');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const targetUser = interaction.options.getUser('target', true);
      const reason = interaction.options.getString('reason') || 'No reason provided.';
      const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      const check = checkModHierarchy(interaction.member, targetUser.id, member, interaction.guild);
      if (!check.ok) {
        await interaction.reply({ content: check.reason, flags: EPHEMERAL });
        return;
      }
      if (!member || !member.kickable) {
        await interaction.reply({ content: 'Cannot kick this member (not found or higher role).', flags: EPHEMERAL });
        return;
      }
      await member.kick(reason);
      const container = buildContainer({
        color: COLORS.WARNING,
        header: '## Member Kicked',
        sections: [`**Member** ${targetUser.tag} (\`${targetUser.id}\`)\n**Mod** ${interaction.user}`, `**Reason** ${reason}`],
      });
      await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
      void logModAction(interaction.guild, {
        action: 'Kick',
        moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
        target: `${targetUser.tag} (\`${targetUser.id}\`)`,
        reason,
        color: COLORS.WARNING,
      });
      return;
    }

    if (sub === 'ban') {
      const denied = requirePerm(interaction, PermissionFlagsBits.BanMembers, 'Ban Members');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const targetUser = interaction.options.getUser('target', true);
      const reason = interaction.options.getString('reason') || 'No reason provided.';
      const deleteDays = interaction.options.getInteger('delete_days') || 0;
      const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      const check = checkModHierarchy(interaction.member, targetUser.id, member, interaction.guild);
      if (!check.ok) {
        await interaction.reply({ content: check.reason, flags: EPHEMERAL });
        return;
      }
      if (member && !member.bannable) {
        await interaction.reply({ content: 'Cannot ban this member (higher role or missing perms).', flags: EPHEMERAL });
        return;
      }
      await interaction.guild.members.ban(targetUser.id, { reason, deleteMessageSeconds: deleteDays * 86400 });
      const container = buildContainer({
        color: COLORS.DANGER,
        header: '## Member Banned',
        sections: [`**Member** ${targetUser.tag} (\`${targetUser.id}\`)\n**Mod** ${interaction.user} · **Purged** \`${deleteDays}d\``, `**Reason** ${reason}`],
      });
      await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
      void logModAction(interaction.guild, {
        action: 'Ban',
        moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
        target: `${targetUser.tag} (\`${targetUser.id}\`)`,
        detail: `Purged ${deleteDays}d`,
        reason,
        color: COLORS.DANGER,
      });
      return;
    }

    if (sub === 'unban') {
      const denied = requirePerm(interaction, PermissionFlagsBits.BanMembers, 'Ban Members');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const userId = interaction.options.getString('user_id', true).trim();
      const reason = interaction.options.getString('reason') || 'Unbanned by moderator.';
      if (!/^\d{15,22}$/.test(userId)) {
        await interaction.reply({ content: 'Please provide a valid numeric Discord user ID.', flags: EPHEMERAL });
        return;
      }
      try {
        await interaction.guild.bans.remove(userId, reason);
        const container = buildContainer({
          color: COLORS.SUCCESS,
          header: '## User Unbanned',
          sections: [`**ID** \`${userId}\` · **Mod** ${interaction.user}`, `**Reason** ${reason}`],
        });
        await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
        void logModAction(interaction.guild, {
          action: 'Unban',
          moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
          target: `\`${userId}\``,
          reason,
          color: COLORS.SUCCESS,
        });
      } catch (error) {
        await interaction.reply({ content: `Unable to unban \`${userId}\`: ${error.message}`, flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'softban') {
      const denied = requirePerm(interaction, PermissionFlagsBits.BanMembers, 'Ban Members');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const targetUser = interaction.options.getUser('target', true);
      const deleteDays = interaction.options.getInteger('delete_days') || 1;
      const reason = interaction.options.getString('reason') || 'Softban (message purge).';
      const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      const check = checkModHierarchy(interaction.member, targetUser.id, member, interaction.guild);
      if (!check.ok) {
        await interaction.reply({ content: check.reason, flags: EPHEMERAL });
        return;
      }
      if (member && !member.bannable) {
        await interaction.reply({ content: 'Cannot softban this member (higher role or missing perms).', flags: EPHEMERAL });
        return;
      }
      await interaction.guild.members.ban(targetUser.id, { reason, deleteMessageSeconds: deleteDays * 86400 });
      await interaction.guild.bans.remove(targetUser.id, 'Softban auto-unban').catch(() => {});
      const container = buildContainer({
        color: COLORS.WARNING,
        header: '## Member Softbanned',
        sections: [`**Member** ${targetUser.tag} (\`${targetUser.id}\`)\n**Mod** ${interaction.user} · **Purged** \`${deleteDays}d\``, `**Reason** ${reason}`],
      });
      await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
      void logModAction(interaction.guild, {
        action: 'Softban',
        moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
        target: `${targetUser.tag} (\`${targetUser.id}\`)`,
        detail: `Purged ${deleteDays}d`,
        reason,
        color: COLORS.WARNING,
      });
      return;
    }

    if (sub === 'tempban') {
      const denied = requirePerm(interaction, PermissionFlagsBits.BanMembers, 'Ban Members');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const targetUser = interaction.options.getUser('target', true);
      const rawDuration = interaction.options.getString('duration', true);
      const reason = interaction.options.getString('reason') || 'No reason provided.';
      const deleteDays = interaction.options.getInteger('delete_days') || 0;
      const durationMs = parseDurationMs(rawDuration);
      if (!durationMs || durationMs < 5 * 60_000 || durationMs > 365 * 86_400_000) {
        await interaction.reply({
          content: 'Invalid duration. Use between `5m` and `365d` (e.g. `1h`, `1d`, `7d`).',
          flags: EPHEMERAL,
        });
        return;
      }
      const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      const check = checkModHierarchy(interaction.member, targetUser.id, member, interaction.guild);
      if (!check.ok) {
        await interaction.reply({ content: check.reason, flags: EPHEMERAL });
        return;
      }
      if (member && !member.bannable) {
        await interaction.reply({ content: 'Cannot tempban this member (higher role or missing perms).', flags: EPHEMERAL });
        return;
      }
      const unbanAt = new Date(Date.now() + durationMs);
      await interaction.guild.members.ban(targetUser.id, {
        reason: `[Tempban ${rawDuration}] ${reason}`,
        deleteMessageSeconds: deleteDays * 86400,
      });
      await createTempBan({
        guildId: interaction.guildId,
        userId: targetUser.id,
        moderatorId: interaction.user.id,
        reason,
        unbanAt,
      });
      const ts = Math.floor(unbanAt.getTime() / 1000);
      const container = buildContainer({
        color: COLORS.DANGER,
        header: '## Member Tempbanned',
        sections: [`**Member** ${targetUser.tag} (\`${targetUser.id}\`)\n**Mod** ${interaction.user} · **Unban** <t:${ts}:R>`, `**Reason** ${reason}`],
      });
      await interaction.reply({ ...v2Payload({ container }), allowedMentions: { parse: [] } });
      void logModAction(interaction.guild, {
        action: 'Tempban',
        moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
        target: `${targetUser.tag} (\`${targetUser.id}\`)`,
        detail: `Duration ${rawDuration} (unban <t:${ts}:f>)`,
        reason,
        color: COLORS.DANGER,
      });
      return;
    }

    if (sub === 'nick') {
      const denied = requirePerm(interaction, PermissionFlagsBits.ManageNicknames, 'Manage Nicknames');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const targetUser = interaction.options.getUser('target', true);
      const nickname = interaction.options.getString('nickname') || null;
      const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      if (!member) {
        await interaction.reply({ content: 'Member not found in this server.', flags: EPHEMERAL });
        return;
      }
      const check = checkModHierarchy(interaction.member, targetUser.id, member, interaction.guild);
      if (!check.ok) {
        await interaction.reply({ content: check.reason, flags: EPHEMERAL });
        return;
      }
      if (!member.manageable) {
        await interaction.reply({ content: 'Bot cannot manage this member nickname (role hierarchy).', flags: EPHEMERAL });
        return;
      }
      await member.setNickname(nickname, `Changed by ${interaction.user.tag}`);
      await interaction.reply({
        content: nickname
          ? `Nickname for **${targetUser.tag}** updated to **${nickname}**.`
          : `Nickname for **${targetUser.tag}** has been reset.`,
        flags: EPHEMERAL,
      });
      void logModAction(interaction.guild, {
        action: 'Nickname',
        moderator: `${interaction.user} (\`${interaction.user.id}\`)`,
        target: `${targetUser.tag} (\`${targetUser.id}\`)`,
        detail: nickname || '(reset)',
        color: COLORS.BRAND,
      });
      return;
    }

    if (sub === 'role') {
      const denied = requirePerm(interaction, PermissionFlagsBits.ManageRoles, 'Manage Roles');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      const action = interaction.options.getString('action', true);
      const targetUser = interaction.options.getUser('target', true);
      const role = interaction.options.getRole('role', true);
      const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
      if (!member) {
        await interaction.reply({ content: 'Member not found in this server.', flags: EPHEMERAL });
        return;
      }
      if (role.managed || role.id === interaction.guildId) {
        await interaction.reply({ content: `Cannot modify managed or \`@everyone\` role ${role}.`, flags: EPHEMERAL });
        return;
      }
      const botMember = interaction.guild.members.me;
      if (botMember && role.position >= botMember.roles.highest.position) {
        await interaction.reply({ content: `Bot cannot manage ${role} (above or equal to bot highest role).`, flags: EPHEMERAL });
        return;
      }
      if (!isGuildOwner(interaction) && role.position >= interaction.member.roles.highest.position) {
        await interaction.reply({ content: `You cannot manage ${role} (above or equal to your highest role).`, flags: EPHEMERAL });
        return;
      }
      if (action === 'add') {
        await member.roles.add(role, `Added by ${interaction.user.tag}`);
        await interaction.reply({ content: `Added ${role} to ${member}.`, flags: EPHEMERAL });
      } else {
        await member.roles.remove(role, `Removed by ${interaction.user.tag}`);
        await interaction.reply({ content: `Removed ${role} from ${member}.`, flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'moderations') {
      const denied = requirePerm(interaction, PermissionFlagsBits.ModerateMembers, 'Moderate Members');
      if (denied) {
        await interaction.reply({ content: denied, flags: EPHEMERAL });
        return;
      }
      await interaction.deferReply({ flags: EPHEMERAL });
      await interaction.guild.members.fetch().catch(() => {});
      const now = Date.now();
      const timedOut = [...interaction.guild.members.cache.values()]
        .filter((m) => m.communicationDisabledUntilTimestamp && m.communicationDisabledUntilTimestamp > now)
        .sort((a, b) => a.communicationDisabledUntilTimestamp - b.communicationDisabledUntilTimestamp);
      if (timedOut.length === 0) {
        await interaction.editReply({ content: 'No active timeouts.' });
        return;
      }
      const lines = timedOut.slice(0, 25).map((m) => {
        const ts = Math.floor(m.communicationDisabledUntilTimestamp / 1000);
        return `${m} (\`${m.id}\`) — expires <t:${ts}:R>`;
      });
      const container = buildContainer({
        color: COLORS.WARNING,
        header: `## Active Timeouts (${timedOut.length})`,
        sections: [lines.join('\n')],
      });
      await interaction.editReply(v2Payload({ container, ephemeral: true }));
      return;
    }

    const denied = requirePerm(interaction, PermissionFlagsBits.ModerateMembers, 'Moderate Members');
    if (denied) {
      await interaction.reply({ content: denied, flags: EPHEMERAL });
      return;
    }
    await interaction.deferReply({ flags: EPHEMERAL });
    await interaction.guild.members.fetch().catch(() => {});
    const staff = [...interaction.guild.members.cache.values()]
      .filter(
        (m) =>
          !m.user.bot &&
          (m.permissions.has(PermissionFlagsBits.Administrator) ||
            m.permissions.has(PermissionFlagsBits.ModerateMembers))
      )
      .sort((a, b) => b.roles.highest.position - a.roles.highest.position);
    const admins = staff.filter((m) => m.permissions.has(PermissionFlagsBits.Administrator)).map((m) => `${m}`);
    const mods = staff.filter((m) => !m.permissions.has(PermissionFlagsBits.Administrator)).map((m) => `${m}`);
    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## Staff (${staff.length})`,
      sections: [
        `**Admin (${admins.length})**\n${admins.slice(0, 20).join(' ') || 'None'}`,
        `**Mod (${mods.length})**\n${mods.slice(0, 25).join(' ') || 'None'}`,
      ],
    });
    await interaction.editReply(v2Payload({ container, ephemeral: true }));
  },
};
