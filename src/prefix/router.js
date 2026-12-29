'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { config } = require('../config');
const {
  addWarning,
  adjustUserXp,
  calculateDailyReward,
  claimDailyXp,
  clearXpBoost,
  createReminder,
  createTempBan,
  getModCase,
  getModCasesByTarget,
  getRecentModCases,
  getSelfRoles,
  getTag,
  getTags,
  getWarningCount,
  resetUserDaily,
  setAfk,
  setCommandPrefix,
  setLogCategoryChannel,
  setLogCategoryEnabled,
  setLogVoiceMediaEnabled,
  setUserXp,
  setXpBoost,
  updateModCaseReason,
} = require('../db/repository');
const { buildSelfRoleSelect } = require('../commands/roles');
const { getActiveXpBoost, sendLevelUpAnnouncement, syncMemberLevelRoles } = require('../features/leveling');
const { buildBotContainer, buildBotMenu } = require('../commands/bot');
const {
  buildCaseDetailContainer,
  buildCasesListContainer,
  buildLogsStatusContainer,
} = require('../commands/logs');
const { buildHelpPayload } = require('../commands/help');
const {
  buildChannelsContainer,
  buildEmojisContainer,
  buildRolesContainer,
} = require('../commands/server');
const {
  buildUserLevelContainer,
  buildUserMediaContainer,
  buildUserPermissionsContainer,
  buildUserProfileContainer,
  buildUserRolesContainer,
  buildUserWarningsContainer,
} = require('../commands/user');
const { buildLeaderboardContainer, buildLeaderboardMenu } = require('../commands/level');
const { getDeletedSnipe, getEditedSnipe } = require('../features/snipe');
const { handleGamePrefixCommand } = require('./games');
const { handleMusicPrefixCommand } = require('./music');
const { invalidateChatterCache } = require('../social/cache');
const { LOG_CATEGORIES, LOG_CATEGORY_LABELS, logModAction, markInternalBotDelete, sendLogTest } = require('../features/auditLog');
const { checkModHierarchy } = require('../utils/permissions');
const { buildNukeConfirmPayload, validateNukeTarget } = require('../features/channelNuke');
const { parseDurationMs } = require('../utils/format');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const DEFAULT_PREFIX = config.defaultPrefix || 'n!';
const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
const PREFIX_COOLDOWN_MS = 2_500;
const prefixCooldowns = new Map();

function pruneCooldowns(now) {
  if (prefixCooldowns.size <= 5000) return;
  for (const [k, exp] of prefixCooldowns.entries()) {
    if (exp <= now) prefixCooldowns.delete(k);
  }
}

function resolveGuildPrefix(settings) {
  const custom = settings?.command_prefix;
  if (typeof custom === 'string' && custom.trim().length >= 1) {
    return custom.trim();
  }
  return DEFAULT_PREFIX;
}

function parsePrefixCommand(content, prefix = DEFAULT_PREFIX) {
  const text = String(content || '').trim();
  const safePrefix = String(prefix || DEFAULT_PREFIX).trim();
  if (!text || !safePrefix) return null;
  if (!text.toLowerCase().startsWith(safePrefix.toLowerCase())) return null;

  const afterPrefix = text.slice(safePrefix.length).trim();
  if (!afterPrefix) return null;

  const parts = afterPrefix.split(/\s+/);
  const command = parts.shift().toLowerCase();
  if (!command || !/^[a-z0-9_-]{1,24}$/.test(command)) return null;

  const rawArgs = afterPrefix.slice(command.length).trim();
  return { command, args: parts, rawArgs };
}

function hasPerm(message, flag) {
  return Boolean(message.member?.permissions?.has(flag));
}

function canControlMusic(message) {
  const botVoiceId = message.guild.members.me?.voice?.channelId;
  if (!botVoiceId) return true;
  if (message.member?.voice?.channelId === botVoiceId) return true;
  return (
    hasPerm(message, PermissionFlagsBits.ModerateMembers) ||
    hasPerm(message, PermissionFlagsBits.MoveMembers)
  );
}

async function resolveTargetUser(message, arg) {
  const mentioned = message.mentions.users.first();
  if (mentioned) return mentioned;
  if (arg && /^\d{15,22}$/.test(arg)) {
    return message.client.users.fetch(arg).catch(() => null);
  }
  return null;
}

async function replyDenied(message, permLabel) {
  await message.reply({
    content: `You need **${permLabel}** permission to use this command.`,
    allowedMentions: { repliedUser: false },
  }).catch(() => {});
}

async function handlePrefixCommand(message, settings) {
  const prefix = resolveGuildPrefix(settings);
  const parsed = parsePrefixCommand(message.content, prefix);
  if (!parsed) return false;

  const { command, args, rawArgs } = parsed;
  const { guild, channel, author, client } = message;
  const memberPerms = message.member?.permissions;

  const now = Date.now();
  const cdKey = `${guild.id}:${author.id}`;
  if (now < (prefixCooldowns.get(cdKey) || 0)) return true;
  prefixCooldowns.set(cdKey, now + PREFIX_COOLDOWN_MS);
  pruneCooldowns(now);

  // --- Public Commands ---
  if (command === 'help' || command === 'h') {
    await message.reply({
      ...buildHelpPayload(client, {
        mode: 'text',
        category: 'home',
        command: null,
        page: 0,
        memberPermissions: memberPerms,
        prefix,
        ephemeral: false,
      }),
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'ping') {
    await message.reply({
      content: `Pong \`${client.ws.ping}ms\` · Prefix \`${prefix}\``,
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'logs' || command === 'log') {
    if (!message.member?.permissions?.has(PermissionFlagsBits.ManageGuild)) {
      await message.reply({ content: 'You need **Manage Server** permission to manage logs.', allowedMentions: { repliedUser: false } }).catch(() => {});
      return true;
    }
    const sub = (args[0] || 'status').toLowerCase();
    if (sub === 'status') {
      const container = await buildLogsStatusContainer(guild);
      await message.reply({ ...v2Payload({ container }), allowedMentions: { repliedUser: false } }).catch(() => {});
      return true;
    }
    if (sub === 'set') {
      const cat = (args[1] || '').toLowerCase();
      const ch = message.mentions.channels.first() || (args[2] ? guild.channels.cache.get(String(args[2]).replace(/[<#>]/g, '')) : null);
      if (!['all', ...LOG_CATEGORIES].includes(cat) || !ch?.isTextBased?.()) {
        await message.reply({ content: `Usage: \`${prefix}logs set <all|message|mod|member|voice|server> <#channel>\``, allowedMentions: { repliedUser: false } }).catch(() => {});
        return true;
      }
      await setLogCategoryChannel(guild.id, cat, ch.id);
      invalidateChatterCache(guild.id);
      const label = cat === 'all' ? 'Default Fallback' : LOG_CATEGORY_LABELS[cat];
      await message.reply({ content: `**${label}** logs routed to <#${ch.id}>.`, allowedMentions: { repliedUser: false } }).catch(() => {});
      return true;
    }
    if (sub === 'toggle') {
      const cat = (args[1] || '').toLowerCase();
      const stateRaw = (args[2] || '').toLowerCase();
      const enabled = ['on', 'true', '1', 'enable'].includes(stateRaw) ? true : ['off', 'false', '0', 'disable'].includes(stateRaw) ? false : null;
      if (![...LOG_CATEGORIES, 'voice_media'].includes(cat) || enabled === null) {
        await message.reply({ content: `Usage: \`${prefix}logs toggle <message|mod|member|voice|server|voice_media> <on|off>\``, allowedMentions: { repliedUser: false } }).catch(() => {});
        return true;
      }
      if (cat === 'voice_media') {
        await setLogVoiceMediaEnabled(guild.id, enabled);
        invalidateChatterCache(guild.id);
        await message.reply({ content: `**Voice Media (Stream/Cam)** logs are now **${enabled ? 'ON' : 'OFF'}**.`, allowedMentions: { repliedUser: false } }).catch(() => {});
        return true;
      }
      await setLogCategoryEnabled(guild.id, cat, enabled);
      invalidateChatterCache(guild.id);
      await message.reply({ content: `**${LOG_CATEGORY_LABELS[cat]}** logs are now **${enabled ? 'ON' : 'OFF'}**.`, allowedMentions: { repliedUser: false } }).catch(() => {});
      return true;
    }
    if (sub === 'case') {
      const num = Number.parseInt(String(args[1] || '').replace(/^#/, ''), 10);
      if (!Number.isFinite(num) || num <= 0) {
        await message.reply({ content: `Usage: \`${prefix}logs case <number>\``, allowedMentions: { repliedUser: false } }).catch(() => {});
        return true;
      }
      const row = await getModCase(guild.id, num);
      await message.reply({ ...v2Payload({ container: buildCaseDetailContainer(row) }), allowedMentions: { repliedUser: false } }).catch(() => {});
      return true;
    }
    if (sub === 'cases') {
      const target = args[1] ? await resolveTargetUser(message, args[1]) : null;
      const rows = target
        ? await getModCasesByTarget(guild.id, target.id, 10)
        : await getRecentModCases(guild.id, 10);
      const title = target ? `Mod Cases — ${target.username}` : 'Recent Mod Cases';
      await message.reply({ ...v2Payload({ container: buildCasesListContainer(rows, title) }), allowedMentions: { repliedUser: false } }).catch(() => {});
      return true;
    }
    if (sub === 'reason') {
      const num = Number.parseInt(String(args[1] || '').replace(/^#/, ''), 10);
      const newReason = args.slice(2).join(' ').trim();
      if (!Number.isFinite(num) || num <= 0 || !newReason) {
        await message.reply({ content: `Usage: \`${prefix}logs reason <number> <new reason>\``, allowedMentions: { repliedUser: false } }).catch(() => {});
        return true;
      }
      const updated = await updateModCaseReason(guild.id, num, newReason);
      await message.reply({
        ...(updated ? v2Payload({ container: buildCaseDetailContainer(updated) }) : { content: `Case \`#${num}\` not found.` }),
        allowedMentions: { repliedUser: false },
      }).catch(() => {});
      return true;
    }
    if (sub === 'test') {
      const cat = (args[1] || 'all').toLowerCase();
      const validCat = cat === 'all' || LOG_CATEGORIES.includes(cat) ? cat : 'all';
      const { sent, skipped } = await sendLogTest(guild, validCat);
      const lines = [];
      if (sent.length > 0) lines.push(`**Sent:** ${sent.join(', ')}`);
      if (skipped.length > 0) lines.push(`**Skipped:** \`${skipped.join(', ')}\``);
      const container = buildContainer({
        color: sent.length > 0 ? COLORS.SUCCESS : COLORS.WARNING,
        header: '## Logger Test Results',
        sections: [lines.join('\n') || 'No active log channels configured.'],
      });
      await message.reply({ ...v2Payload({ container }), allowedMentions: { repliedUser: false } }).catch(() => {});
      return true;
    }
    await message.reply({ content: `Usage: \`${prefix}logs [status|set|toggle|case|cases|reason|test]\``, allowedMentions: { repliedUser: false } }).catch(() => {});
    return true;
  }

  if (command === 'bot' || command === 'about') {
    const allowedViews = new Set(['about', 'stats', 'features']);
    const view = allowedViews.has((args[0] || '').toLowerCase()) ? args[0].toLowerCase() : 'about';
    const container = await buildBotContainer(client, guild, view);
    await message.reply({
      ...v2Payload({ container, actionRows: [buildBotMenu(view)] }),
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'server' || command === 'serverinfo') {
    const mode = (args[0] || 'info').toLowerCase();
    let container;
    if (mode === 'roles') container = buildRolesContainer(guild);
    else if (mode === 'emojis') container = buildEmojisContainer(guild);
    else if (mode === 'channels') container = buildChannelsContainer(guild);
    else if (mode === 'icon') {
      const iconUrl = guild.iconURL({ size: 1024 });
      container = buildContainer({
        color: COLORS.BRAND,
        header: `## ${guild.name} — Icon`,
        mediaUrl: iconUrl || undefined,
        sections: iconUrl ? [] : ['No server icon set.'],
      });
    } else {
      const owner = await guild.fetchOwner().catch(() => null);
      const createdTs = Math.floor(guild.createdTimestamp / 1000);
      container = buildContainer({
        color: COLORS.BRAND,
        header: `## ${guild.name}\n**Owner** ${owner ? owner.user.tag : 'Unknown'}\n**Members** \`${guild.memberCount.toLocaleString()}\` · **Roles** \`${Math.max(0, guild.roles.cache.size - 1)}\` · **Emojis** \`${guild.emojis.cache.size}\``,
        thumbnailUrl: guild.iconURL({ size: 512 }),
        sections: [
          `**Boosts** \`${guild.premiumSubscriptionCount || 0}\` (Tier ${guild.premiumTier}) · **Prefix** \`${prefix}\``,
        ],
        footer: `ID ${guild.id} · Created <t:${createdTs}:R>`,
      });
    }
    await message.reply({
      ...v2Payload({ container }),
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'myinfo') {
    const mode = (args[0] || 'overview').toLowerCase();
    let container;
    if (mode === 'level') container = await buildUserLevelContainer(guild.id, author);
    else if (mode === 'roles') container = await buildUserRolesContainer(guild, author);
    else if (mode === 'permissions' || mode === 'perms') container = await buildUserPermissionsContainer(guild, author);
    else if (mode === 'warnings' || mode === 'warns') container = await buildUserWarningsContainer(guild.id, author, true);
    else if (mode === 'media') container = await buildUserMediaContainer(client, author);
    else container = await buildUserProfileContainer(guild, author);
    await message.reply({
      ...v2Payload({ container }),
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'user' || command === 'userinfo') {
    const target = (await resolveTargetUser(message, args[0])) || author;
    const container = await buildUserProfileContainer(guild, target);
    await message.reply({
      ...v2Payload({ container }),
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'rank' || command === 'level') {
    const target = (await resolveTargetUser(message, args[0])) || author;
    const container = await buildUserLevelContainer(guild.id, target);
    await message.reply({
      ...v2Payload({ container }),
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'lb' || command === 'leaderboard') {
    const container = await buildLeaderboardContainer(guild, author.id, 10);
    await message.reply({
      ...v2Payload({ container, actionRows: [buildLeaderboardMenu()] }),
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'daily') {
    const result = await claimDailyXp(guild.id, author.id);
    if (!result.claimed) {
      const nextTs = Math.floor(result.nextClaimAt.getTime() / 1000);
      await message.reply({
        content: `Kamu sudah klaim hari ini! Bisa klaim lagi <t:${nextTs}:R>. (Streak: **${result.streak} hari**)`,
        allowedMentions: { repliedUser: false },
      }).catch(() => {});
      return true;
    }
    let unlockedRoles = [];
    if (result.leveledUp) {
      const member = message.member || await guild.members.fetch(author.id).catch(() => null);
      const synced = await syncMemberLevelRoles(guild, member, result.level, {
        reason: `Reached level ${result.level}`,
      });
      unlockedRoles = synced.added;
      await sendLevelUpAnnouncement({
        guild,
        user: author,
        member,
        level: result.level,
        fallbackChannel: channel,
        unlockedRoles,
      });
    }
    const streakSuffix = result.streak >= 10
      ? ' (MAX)'
      : ` · Next: \`+${calculateDailyReward(result.streak + 1)} XP\``;
    const sections = [`**+${result.rewardXp} XP** · Streak \`${result.streak}d\`${streakSuffix} · Lv \`${result.level}\` · \`${result.xp.toLocaleString()} XP\``];
    if (result.leveledUp) {
      const bonus = unlockedRoles.length > 0 ? `\nUnlocked: ${unlockedRoles.join(', ')}` : '';
      sections.push(`Level up: \`${result.previousLevel}\` → \`${result.level}\`${bonus}`);
    }
    const container = buildContainer({
      color: COLORS.GOLD,
      header: '## Daily Claimed',
      sections,
      footer: 'Daily streak climbs every day up to Day 10 (+750 XP)',
    });
    await message.reply({
      ...v2Payload({ container }),
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'afk') {
    const reason = rawArgs || 'AFK';
    const saved = await setAfk(guild.id, author.id, reason);
    await message.reply({
      content: `AFK set: **${saved.reason}**`,
      allowedMentions: { parse: [], repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'roles' || command === 'selfroles') {
    const entries = await getSelfRoles(guild.id);
    const valid = entries.filter((e) => guild.roles.cache.has(e.role_id));
    if (valid.length === 0) {
      await message.reply('No self-assignable roles configured yet.').catch(() => {});
      return true;
    }
    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## Self-Roles (${valid.length})`,
      sections: [valid.map((e) => `<@&${e.role_id}>${e.description ? ` — ${e.description}` : ''}`).join('\n').slice(0, 3800)],
    });
    const row = buildSelfRoleSelect(guild, valid);
    await message.reply({ ...v2Payload({ container, actionRows: row ? [row] : [] }), allowedMentions: { repliedUser: false } }).catch(() => {});
    return true;
  }

  if (command === 'tag') {
    if (!args[0]) {
      const tags = await getTags(guild.id);
      await message.reply(tags.length > 0 ? `Tags: ${tags.map((t) => `\`${t.name}\``).join(' · ')}` : 'No tags configured.').catch(() => {});
      return true;
    }
    const tag = await getTag(guild.id, args[0]);
    if (!tag) {
      await message.reply(`Tag \`${args[0]}\` not found.`).catch(() => {});
      return true;
    }
    const container = buildContainer({ color: COLORS.BRAND, header: `## ${tag.name}`, sections: [tag.content] });
    await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (command === 'remind') {
    const delayMs = parseDurationMs(args[0]);
    const note = args.slice(1).join(' ').trim();
    if (!delayMs || delayMs < 60_000 || delayMs > 30 * 86_400_000 || !note) {
      await message.reply(`Usage: \`${prefix}remind <1m-30d> <message>\``).catch(() => {});
      return true;
    }
    const remindAt = new Date(Date.now() + delayMs);
    try {
      const saved = await createReminder({ guildId: guild.id, channelId: channel.id, userId: author.id, message: note, remindAt });
      await message.reply(`Reminder \`#${saved.id}\` set for <t:${Math.floor(remindAt.getTime() / 1000)}:R>.`).catch(() => {});
    } catch (error) {
      await message.reply(error.message).catch(() => {});
    }
    return true;
  }

  if (await handleGamePrefixCommand({ message, guild, channel, author, command, args, rawArgs, prefix, resolveTargetUser })) {
    return true;
  }

  if (command === 'sync') {
    if (!hasPerm(message, PermissionFlagsBits.ManageGuild)) {
      await replyDenied(message, 'Manage Server');
      return true;
    }
    const fetched = await message.client.application?.commands?.fetch().catch(() => null);
    await message.reply({
      content: `Synced global command cache: \`${fetched ? fetched.size : 0}\` slash command(s) live from Discord API. Press \`Ctrl+R\` in Discord Desktop to refresh client cache.`,
      allowedMentions: { parse: [], repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'membercount' || command === 'mc') {
    const bots = guild.members.cache.filter((m) => m.user.bot).size;
    const humans = Math.max(0, guild.members.cache.size - bots);
    await message.reply({
      content: `Members: \`${guild.memberCount.toLocaleString()}\` (${humans} humans · ${bots} bots cached)`,
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'snipe' || command === 'editsnipe') {
    if (command === 'editsnipe') {
      const entry = getEditedSnipe(channel.id);
      if (!entry) {
        await message.reply('Nothing recently edited in this channel.').catch(() => {});
        return true;
      }
      const container = buildContainer({
        color: COLORS.GOLD,
        header: `## Edited Message · ${entry.authorTag}`,
        sections: [`**Before**\n${entry.before}`, `**After**\n${entry.after}`],
      });
      await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const entry = getDeletedSnipe(channel.id);
    if (!entry) {
      await message.reply('Nothing recently deleted in this channel.').catch(() => {});
      return true;
    }
    const container = buildContainer({
      color: COLORS.DANGER,
      header: `## Deleted Message · ${entry.authorTag}`,
      sections: [entry.content || '*Attachment only*'],
      mediaUrl: entry.attachment || undefined,
    });
    await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (command === 'softban') {
    if (!hasPerm(message, PermissionFlagsBits.BanMembers)) {
      await replyDenied(message, 'Ban Members');
      return true;
    }
    const target = await resolveTargetUser(message, args[0]);
    const reason = args.slice(1).join(' ').trim() || 'Softban (message purge).';
    if (!target) {
      await message.reply(`Usage: \`${prefix}softban <@user|id> [reason]\``).catch(() => {});
      return true;
    }
    const member = await guild.members.fetch(target.id).catch(() => null);
    const check = checkModHierarchy(message.member, target.id, member, guild);
    if (!check.ok) {
      await message.reply(check.reason).catch(() => {});
      return true;
    }
    if (member && !member.bannable) {
      await message.reply('Cannot softban this member.').catch(() => {});
      return true;
    }
    await guild.members.ban(target.id, { reason, deleteMessageSeconds: 86400 });
    await guild.bans.remove(target.id, 'Softban auto-unban').catch(() => {});
    await message.reply(`Softbanned **${target.tag}** (1d messages purged).`).catch(() => {});
    void logModAction(guild, {
      action: 'Softban',
      moderator: `${author} (\`${author.id}\`)`,
      target: `${target.tag} (\`${target.id}\`)`,
      detail: 'Purged 1d',
      reason,
      color: COLORS.WARNING,
    });
    return true;
  }

  if (command === 'tempban') {
    if (!hasPerm(message, PermissionFlagsBits.BanMembers)) {
      await replyDenied(message, 'Ban Members');
      return true;
    }
    const target = await resolveTargetUser(message, args[0]);
    const rawDuration = args[1];
    const durationMs = parseDurationMs(rawDuration);
    const reason = args.slice(2).join(' ').trim() || 'No reason provided.';
    if (!target || !durationMs || durationMs < 5 * 60_000 || durationMs > 365 * 86_400_000) {
      await message.reply(`Usage: \`${prefix}tempban <@user|id> <5m-365d> [reason]\``).catch(() => {});
      return true;
    }
    const member = await guild.members.fetch(target.id).catch(() => null);
    const check = checkModHierarchy(message.member, target.id, member, guild);
    if (!check.ok) {
      await message.reply(check.reason).catch(() => {});
      return true;
    }
    if (member && !member.bannable) {
      await message.reply('Cannot tempban this member.').catch(() => {});
      return true;
    }
    const unbanAt = new Date(Date.now() + durationMs);
    await guild.members.ban(target.id, { reason: `[Tempban ${rawDuration}] ${reason}` });
    await createTempBan({
      guildId: guild.id,
      userId: target.id,
      moderatorId: author.id,
      reason,
      unbanAt,
    });
    const ts = Math.floor(unbanAt.getTime() / 1000);
    await message.reply(`Tempbanned **${target.tag}** (unban <t:${ts}:R>).`).catch(() => {});
    void logModAction(guild, {
      action: 'Tempban',
      moderator: `${author} (\`${author.id}\`)`,
      target: `${target.tag} (\`${target.id}\`)`,
      detail: `Duration ${rawDuration}`,
      reason,
      color: COLORS.DANGER,
    });
    return true;
  }

  if (await handleMusicPrefixCommand({ message, guild, channel, author, command, args, rawArgs, prefix, canControlMusic })) {
    return true;
  }

  // --- Prefix Configuration ---
  if (command === 'prefix') {
    if (!args[0]) {
      await message.reply({
        content: `Active prefix: \`${prefix}\` (e.g. \`${prefix}help\`, \`${prefix}play\`).${hasPerm(message, PermissionFlagsBits.ManageGuild) ? ` Change with \`${prefix}prefix <new>\`.` : ''}`,
        allowedMentions: { repliedUser: false },
      }).catch(() => {});
      return true;
    }
    if (!hasPerm(message, PermissionFlagsBits.ManageGuild)) {
      await replyDenied(message, 'Manage Server');
      return true;
    }
    try {
      const saved = await setCommandPrefix(guild.id, args[0]);
      invalidateChatterCache(guild.id);
      await message.reply(`Command prefix updated to \`${saved.command_prefix}\`.`).catch(() => {});
    } catch (error) {
      await message.reply(error.message).catch(() => {});
    }
    return true;
  }

  // --- Staff Moderation Prefix Commands ---
  if (command === 'purge' || command === 'clear') {
    if (!hasPerm(message, PermissionFlagsBits.ManageMessages)) {
      await replyDenied(message, 'Manage Messages');
      return true;
    }
    const amount = Number.parseInt(args[0], 10);
    if (!Number.isFinite(amount) || amount < 1 || amount > 100) {
      await message.reply(`Usage: \`${prefix}${command} <1-100>\``).catch(() => {});
      return true;
    }
    const fetched = await channel.messages.fetch({ limit: 100 });
    const cutoff = Date.now() - FOURTEEN_DAYS_MS;
    const toDelete = [...fetched.filter((m) => m.id !== message.id && m.createdTimestamp > cutoff).values()].slice(0, amount);
    await message.delete().catch(() => {});
    if (toDelete.length === 0) {
      await channel.send('No deletable messages under 14 days old were found.').catch(() => {});
      return true;
    }
    const deleted = await channel.bulkDelete(toDelete, true);
    const notice = await channel.send(`Deleted **${deleted.size}** message(s).`).catch(() => null);
    if (notice) {
      setTimeout(() => {
        markInternalBotDelete(notice.id);
        notice.delete().catch(() => {});
      }, 5000).unref?.();
    }
    void logModAction(guild, {
      action: 'Purge',
      moderator: `${author} (\`${author.id}\`)`,
      target: `${channel}`,
      detail: `${deleted.size} message(s)`,
      color: COLORS.WARNING,
    });
    return true;
  }

  if (command === 'warn') {
    if (!hasPerm(message, PermissionFlagsBits.ModerateMembers)) {
      await replyDenied(message, 'Moderate Members');
      return true;
    }
    const target = await resolveTargetUser(message, args[0]);
    const reason = args.slice(1).join(' ').trim() || 'No reason provided.';
    if (!target) {
      await message.reply(`Usage: \`${prefix}warn <@user|id> <reason>\``).catch(() => {});
      return true;
    }
    const targetMember = await guild.members.fetch(target.id).catch(() => null);
    const check = checkModHierarchy(message.member, target.id, targetMember, guild);
    if (!check.ok) {
      await message.reply(check.reason).catch(() => {});
      return true;
    }
    const record = await addWarning(guild.id, target.id, author.id, reason);
    const warnTotal = await getWarningCount(guild.id, target.id).catch(() => 0);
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
      sections: [`**Member** ${target} (\`${target.id}\`)\n**Mod** ${author} · **Total** \`${warnTotal}\`${escalationNote}`, `**Reason** ${record.reason}`],
    });
    await channel.send({ ...v2Payload({ container }), allowedMentions: { parse: [] } }).catch(() => {});
    void logModAction(guild, {
      action: `Warn #${record.id}`,
      moderator: `${author} (\`${author.id}\`)`,
      target: `${target.tag} (\`${target.id}\`)`,
      reason: record.reason,
      color: COLORS.DANGER,
    });
    return true;
  }

  if (command === 'warnings' || command === 'warns') {
    if (!hasPerm(message, PermissionFlagsBits.ModerateMembers)) {
      await replyDenied(message, 'Moderate Members');
      return true;
    }
    await message.reply({
      content: 'Use `/mod warn list` to view warnings privately.',
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'timeout' || command === 'mute') {
    if (!hasPerm(message, PermissionFlagsBits.ModerateMembers)) {
      await replyDenied(message, 'Moderate Members');
      return true;
    }
    const target = await resolveTargetUser(message, args[0]);
    const minutes = Number.parseInt(args[1], 10);
    const reason = args.slice(2).join(' ').trim() || 'No reason provided.';
    if (!target || !Number.isFinite(minutes) || minutes < 1 || minutes > 40320) {
      await message.reply(`Usage: \`${prefix}${command} <@user|id> <minutes> [reason]\``).catch(() => {});
      return true;
    }
    const member = await guild.members.fetch(target.id).catch(() => null);
    const check = checkModHierarchy(message.member, target.id, member, guild);
    if (!check.ok) {
      await message.reply(check.reason).catch(() => {});
      return true;
    }
    if (!member || !member.moderatable) {
      await message.reply('Cannot timeout this member (not found or higher role).').catch(() => {});
      return true;
    }
    await member.timeout(minutes * 60_000, reason);
    await message.reply(`Timed out **${target.tag}** for \`${minutes}m\`.`).catch(() => {});
    void logModAction(guild, {
      action: 'Timeout',
      moderator: `${author} (\`${author.id}\`)`,
      target: `${target.tag} (\`${target.id}\`)`,
      detail: `${minutes}m`,
      reason,
      color: COLORS.WARNING,
    });
    return true;
  }

  if (command === 'untimeout' || command === 'unmute') {
    if (!hasPerm(message, PermissionFlagsBits.ModerateMembers)) {
      await replyDenied(message, 'Moderate Members');
      return true;
    }
    const target = await resolveTargetUser(message, args[0]);
    if (!target) {
      await message.reply(`Usage: \`${prefix}${command} <@user|id>\``).catch(() => {});
      return true;
    }
    const member = await guild.members.fetch(target.id).catch(() => null);
    const check = checkModHierarchy(message.member, target.id, member, guild);
    if (!check.ok) {
      await message.reply(check.reason).catch(() => {});
      return true;
    }
    if (!member || !member.moderatable) {
      await message.reply('Cannot untimeout this member.').catch(() => {});
      return true;
    }
    await member.timeout(null, `Removed by ${author.tag}`);
    await message.reply(`Timeout removed for **${target.tag}**.`).catch(() => {});
    void logModAction(guild, {
      action: 'Untimeout',
      moderator: `${author} (\`${author.id}\`)`,
      target: `${target.tag} (\`${target.id}\`)`,
      color: COLORS.SUCCESS,
    });
    return true;
  }

  if (command === 'kick') {
    if (!hasPerm(message, PermissionFlagsBits.KickMembers)) {
      await replyDenied(message, 'Kick Members');
      return true;
    }
    const target = await resolveTargetUser(message, args[0]);
    const reason = args.slice(1).join(' ').trim() || 'No reason provided.';
    if (!target) {
      await message.reply(`Usage: \`${prefix}kick <@user|id> [reason]\``).catch(() => {});
      return true;
    }
    const member = await guild.members.fetch(target.id).catch(() => null);
    const check = checkModHierarchy(message.member, target.id, member, guild);
    if (!check.ok) {
      await message.reply(check.reason).catch(() => {});
      return true;
    }
    if (!member || !member.kickable) {
      await message.reply('Cannot kick this member.').catch(() => {});
      return true;
    }
    await member.kick(reason);
    await message.reply(`Kicked **${target.tag}**. Reason: ${reason}`).catch(() => {});
    void logModAction(guild, {
      action: 'Kick',
      moderator: `${author} (\`${author.id}\`)`,
      target: `${target.tag} (\`${target.id}\`)`,
      reason,
      color: COLORS.WARNING,
    });
    return true;
  }

  if (command === 'ban') {
    if (!hasPerm(message, PermissionFlagsBits.BanMembers)) {
      await replyDenied(message, 'Ban Members');
      return true;
    }
    const target = await resolveTargetUser(message, args[0]);
    const reason = args.slice(1).join(' ').trim() || 'No reason provided.';
    if (!target) {
      await message.reply(`Usage: \`${prefix}ban <@user|id> [reason]\``).catch(() => {});
      return true;
    }
    const member = await guild.members.fetch(target.id).catch(() => null);
    const check = checkModHierarchy(message.member, target.id, member, guild);
    if (!check.ok) {
      await message.reply(check.reason).catch(() => {});
      return true;
    }
    if (member && !member.bannable) {
      await message.reply('Cannot ban this member.').catch(() => {});
      return true;
    }
    await guild.members.ban(target.id, { reason });
    await message.reply(`Banned **${target.tag}**. Reason: ${reason}`).catch(() => {});
    void logModAction(guild, {
      action: 'Ban',
      moderator: `${author} (\`${author.id}\`)`,
      target: `${target.tag} (\`${target.id}\`)`,
      reason,
      color: COLORS.DANGER,
    });
    return true;
  }

  if (command === 'slowmode') {
    if (!hasPerm(message, PermissionFlagsBits.ManageChannels)) {
      await replyDenied(message, 'Manage Channels');
      return true;
    }
    const seconds = Number.parseInt(args[0], 10);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 21600) {
      await message.reply(`Usage: \`${prefix}slowmode <0-21600>\``).catch(() => {});
      return true;
    }
    await channel.setRateLimitPerUser(seconds, `Updated by ${author.tag}`);
    await message.reply(seconds === 0 ? 'Slowmode disabled.' : `Slowmode set to \`${seconds}s\`.`).catch(() => {});
    void logModAction(guild, {
      action: 'Slowmode',
      moderator: `${author} (\`${author.id}\`)`,
      target: `${channel}`,
      detail: `${seconds}s`,
      color: COLORS.WARNING,
    });
    return true;
  }

  if (command === 'resetdaily') {
    const canXp =
      hasPerm(message, PermissionFlagsBits.ModerateMembers) ||
      hasPerm(message, PermissionFlagsBits.ManageGuild);
    if (!canXp) {
      await replyDenied(message, 'Moderate Members');
      return true;
    }
    const target = await resolveTargetUser(message, args[0]);
    if (!target) {
      await message.reply(`Usage: \`${prefix}resetdaily <@user|id> [streak] [reason]\``).catch(() => {});
      return true;
    }
    if (target.bot) {
      await message.reply('Cannot reset daily for bot accounts.').catch(() => {});
      return true;
    }
    const resetStreak = (args[1] || '').toLowerCase() === 'streak';
    const reason = args.slice(resetStreak ? 2 : 1).join(' ').trim() || 'Moderator daily reset';
    const res = await resetUserDaily(guild.id, target.id, { resetStreak });
    const container = buildContainer({
      color: COLORS.BRAND,
      header: '## Daily Reset',
      sections: [
        `**Member:** ${target} (\`${target.id}\`)\n**Cooldown:** Cleared (can claim now)\n**Streak:** ${resetStreak ? `\`${res.prevStreak}d\` → \`0d\`` : `\`${res.prevStreak}d\` preserved`}\n**Reason:** ${reason}`,
      ],
      footer: `By ${author.tag}`,
    });
    await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    void logModAction(guild, {
      action: 'Daily Reset',
      moderator: `${author} (\`${author.id}\`)`,
      target: `${target.tag} (\`${target.id}\`)`,
      detail: resetStreak ? `Cooldown cleared & streak ${res.prevStreak}d → 0d` : `Cooldown cleared (streak ${res.prevStreak}d kept)`,
      reason,
      color: COLORS.BRAND,
    });
    return true;
  }

  if (command === 'xp') {
    const canXp =
      hasPerm(message, PermissionFlagsBits.ModerateMembers) ||
      hasPerm(message, PermissionFlagsBits.ManageGuild);
    if (!canXp) {
      await replyDenied(message, 'Moderate Members');
      return true;
    }
    const rawMode = (args[0] || '').toLowerCase();
    if (rawMode === 'boost') {
      const subArg = (args[1] || '').toLowerCase();
      if (!subArg || subArg === 'status') {
        const boost = getActiveXpBoost(settings);
        const body = boost.active
          ? `**Multiplier:** \`${boost.multiplier}x\`${boost.label ? `\n**Event:** ${boost.label}` : ''}\n**Ends:** <t:${Math.floor(boost.expiresAt.getTime() / 1000)}:R>`
          : 'No active XP boost event (`1x`).';
        await message.reply({
          ...v2Payload({ container: buildContainer({ color: boost.active ? COLORS.GOLD : COLORS.BRAND, header: '## XP Boost Status', sections: [body] }) }),
          allowedMentions: { parse: [], repliedUser: false },
        }).catch(() => {});
        return true;
      }
      if (subArg === 'stop' || subArg === 'off') {
        await clearXpBoost(guild.id);
        invalidateChatterCache(guild.id);
        await message.reply({ content: 'XP boost event stopped (`1x`).', allowedMentions: { repliedUser: false } }).catch(() => {});
        void logModAction(guild, {
          action: 'XP Boost Stop',
          moderator: `${author} (\`${author.id}\`)`,
          target: 'Server-wide',
          detail: 'Reset to 1x',
          reason: 'Moderator stopped XP boost event',
          color: COLORS.WARNING,
        });
        return true;
      }
      const mult = Number.parseFloat(subArg.replace(/x$/i, ''));
      const durationMs = parseDurationMs(args[2] || '');
      if (!Number.isFinite(mult) || mult < 1.5 || mult > 5 || !durationMs || durationMs < 5 * 60_000 || durationMs > 7 * 24 * 3600_000) {
        await message.reply(`Usage: \`${prefix}xp boost <1.5-5> <5m-7d> [label]\` or \`${prefix}xp boost stop\``).catch(() => {});
        return true;
      }
      const announceCh = message.mentions.channels.first() || null;
      const label = args
        .slice(3)
        .filter((tok) => !/^<#\d{17,20}>$/.test(tok))
        .join(' ')
        .trim()
        .slice(0, 80) || null;
      const expiresAt = new Date(Date.now() + durationMs);
      await setXpBoost(guild.id, { multiplier: mult, expiresAt, label });
      invalidateChatterCache(guild.id);
      const expTs = Math.floor(expiresAt.getTime() / 1000);
      const container = buildContainer({
        color: COLORS.GOLD,
        header: '## XP Boost Event Active',
        sections: [`**Multiplier:** \`${mult}x\`${label ? `\n**Event:** ${label}` : ''}\n**Ends:** <t:${expTs}:F> (<t:${expTs}:R>)`],
        footer: `Started by ${author.tag}`,
      });
      await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      if (announceCh && announceCh.isTextBased() && announceCh.id !== channel.id) {
        await announceCh.send({ ...v2Payload({ container }), allowedMentions: { parse: [] } }).catch(() => {});
      }
      void logModAction(guild, {
        action: 'XP Boost Start',
        moderator: `${author} (\`${author.id}\`)`,
        target: 'Server-wide',
        detail: `${mult}x · ends <t:${expTs}:R>${label ? ` (${label})` : ''}`,
        reason: label || 'Event XP boost',
        color: COLORS.GOLD,
      });
      return true;
    }
    if (rawMode === 'daily-reset' || rawMode === 'resetdaily') {
      const target = await resolveTargetUser(message, args[1]);
      if (!target) {
        await message.reply(`Usage: \`${prefix}xp daily-reset <@user|id> [streak] [reason]\``).catch(() => {});
        return true;
      }
      if (target.bot) {
        await message.reply('Cannot reset daily for bot accounts.').catch(() => {});
        return true;
      }
      const resetStreak = (args[2] || '').toLowerCase() === 'streak';
      const reason = args.slice(resetStreak ? 3 : 2).join(' ').trim() || 'Moderator daily reset';
      const res = await resetUserDaily(guild.id, target.id, { resetStreak });
      const container = buildContainer({
        color: COLORS.BRAND,
        header: '## Daily Reset',
        sections: [
          `**Member:** ${target} (\`${target.id}\`)\n**Cooldown:** Cleared (can claim now)\n**Streak:** ${resetStreak ? `\`${res.prevStreak}d\` → \`0d\`` : `\`${res.prevStreak}d\` preserved`}\n**Reason:** ${reason}`,
        ],
        footer: `By ${author.tag}`,
      });
      await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      void logModAction(guild, {
        action: 'Daily Reset',
        moderator: `${author} (\`${author.id}\`)`,
        target: `${target.tag} (\`${target.id}\`)`,
        detail: resetStreak ? `Cooldown cleared & streak ${res.prevStreak}d → 0d` : `Cooldown cleared (streak ${res.prevStreak}d kept)`,
        reason,
        color: COLORS.BRAND,
      });
      return true;
    }
    const modeMap = { add: 'add', '+': 'add', remove: 'remove', sub: 'remove', '-': 'remove', set: 'set', reset: 'reset' };
    const mode = modeMap[rawMode];
    const target = await resolveTargetUser(message, args[1]);
    if (!mode || !target) {
      await message.reply(`Usage: \`${prefix}xp <add|remove|set|reset|boost|daily-reset> ...\``).catch(() => {});
      return true;
    }
    if (target.bot) {
      await message.reply('Cannot adjust XP for bot accounts.').catch(() => {});
      return true;
    }
    const amount = mode === 'reset' ? 0 : Number.parseInt(args[2], 10);
    if (mode !== 'reset' && (!Number.isFinite(amount) || (mode === 'set' ? amount < 0 : amount < 1))) {
      await message.reply(`Provide a valid XP amount. Usage: \`${prefix}xp ${mode} <@user> <amount> [reason]\``).catch(() => {});
      return true;
    }
    const reason = args.slice(mode === 'reset' ? 2 : 3).join(' ').trim() || 'Moderator XP adjustment';
    const res =
      mode === 'add' ? await adjustUserXp(guild.id, target.id, amount)
        : mode === 'remove' ? await adjustUserXp(guild.id, target.id, -amount)
          : await setUserXp(guild.id, target.id, mode === 'reset' ? 0 : amount);

    const member = await guild.members.fetch(target.id).catch(() => null);
    const { added: unlockedRoles, removed: removedRoles } = member
      ? await syncMemberLevelRoles(guild, member, res.level, {
        revokeAbove: mode !== 'add' || res.level < res.prevLevel,
        reason: `XP adjusted by ${author.tag}`,
      })
      : { added: [], removed: [] };

    if (res.level > res.prevLevel) {
      await sendLevelUpAnnouncement({
        guild,
        user: target,
        member,
        level: res.level,
        fallbackChannel: channel,
        unlockedRoles,
      });
    }

    const actionLabel = mode === 'add' ? 'XP Add' : mode === 'remove' ? 'XP Remove' : mode === 'set' ? 'XP Set' : 'XP Reset';
    const color = mode === 'add' ? COLORS.SUCCESS : mode === 'remove' ? COLORS.WARNING : mode === 'reset' ? COLORS.DANGER : COLORS.BRAND;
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
      footer: `By ${author.tag}`,
    });
    await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    void logModAction(guild, {
      action: actionLabel,
      moderator: `${author} (\`${author.id}\`)`,
      target: `${target.tag} (\`${target.id}\`)`,
      detail: `${res.prevXp.toLocaleString()} → ${res.xp.toLocaleString()} XP (Lv ${res.prevLevel} → ${res.level})${roleDetail}`,
      reason,
      color,
    });
    return true;
  }

  if (command === 'nuke') {
    const targetCh = message.mentions.channels.first() || channel;
    const reasonArgs = message.mentions.channels.size > 0 ? args.slice(1).join(' ') : rawArgs;
    const reason = reasonArgs.trim() || 'Channel nuke';
    const check = validateNukeTarget(guild, targetCh, message.member);
    if (!check.ok) {
      await message.reply(check.error).catch(() => {});
      return true;
    }
    await message.reply(
      buildNukeConfirmPayload({
        guild,
        channel: targetCh,
        ownerId: author.id,
        reason,
        ephemeral: false,
      })
    ).catch(() => {});
    return true;
  }

  if (command === 'lock' || command === 'unlock') {
    if (!hasPerm(message, PermissionFlagsBits.ManageChannels)) {
      await replyDenied(message, 'Manage Channels');
      return true;
    }
    const isLock = command === 'lock';
    const reason = rawArgs || (isLock ? 'Locked by moderator.' : 'Unlocked by moderator.');
    await channel.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: isLock ? false : null }, { reason });
    const container = buildContainer({
      color: isLock ? COLORS.DANGER : COLORS.SUCCESS,
      header: isLock ? '## Channel Locked' : '## Channel Unlocked',
      sections: [`**Channel** ${channel} · **Mod** ${author}\n**Reason** ${reason}`],
    });
    await channel.send({ ...v2Payload({ container }), allowedMentions: { parse: [] } }).catch(() => {});
    void logModAction(guild, {
      action: isLock ? 'Channel Lock' : 'Channel Unlock',
      moderator: `${author} (\`${author.id}\`)`,
      target: `${channel}`,
      reason,
      color: isLock ? COLORS.DANGER : COLORS.SUCCESS,
    });
    return true;
  }

  if (command === 'say') {
    if (!hasPerm(message, PermissionFlagsBits.ManageMessages)) {
      await replyDenied(message, 'Manage Messages');
      return true;
    }
    if (!rawArgs) {
      await message.reply(`Usage: \`${prefix}say <message>\``).catch(() => {});
      return true;
    }
    await message.delete().catch(() => {});
    await channel.send({
      content: rawArgs.slice(0, 2000),
      allowedMentions: { parse: hasPerm(message, PermissionFlagsBits.MentionEveryone) ? ['everyone', 'roles', 'users'] : ['users'] },
    }).catch(() => {});
    return true;
  }

  if (command === 'announce') {
    if (!hasPerm(message, PermissionFlagsBits.ManageMessages)) {
      await replyDenied(message, 'Manage Messages');
      return true;
    }
    const sepIdx = rawArgs.indexOf('|');
    if (sepIdx === -1) {
      await message.reply(`Usage: \`${prefix}announce <title> | <message>\``).catch(() => {});
      return true;
    }
    const title = rawArgs.slice(0, sepIdx).trim();
    const body = rawArgs.slice(sepIdx + 1).trim();
    if (!title || !body) {
      await message.reply(`Usage: \`${prefix}announce <title> | <message>\``).catch(() => {});
      return true;
    }
    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## ${title.slice(0, 200)}`,
      sections: [body.slice(0, 3800)],
      footer: `By ${author.tag}`,
    });
    await channel.send({ ...v2Payload({ container }), allowedMentions: { parse: [] } }).catch(() => {});
    return true;
  }

  if (command === 'nick') {
    if (!hasPerm(message, PermissionFlagsBits.ManageNicknames)) {
      await replyDenied(message, 'Manage Nicknames');
      return true;
    }
    const target = await resolveTargetUser(message, args[0]);
    if (!target) {
      await message.reply(`Usage: \`${prefix}nick <@user|id> [new nickname]\``).catch(() => {});
      return true;
    }
    const member = await guild.members.fetch(target.id).catch(() => null);
    const check = checkModHierarchy(message.member, target.id, member, guild);
    if (!check.ok) {
      await message.reply(check.reason).catch(() => {});
      return true;
    }
    if (!member || !member.manageable) {
      await message.reply('Cannot change nickname for this member.').catch(() => {});
      return true;
    }
    const nickname = args.slice(1).join(' ').trim().slice(0, 32) || null;
    await member.setNickname(nickname, `Changed by ${author.tag}`);
    await message.reply(nickname ? `Nickname for **${target.tag}** set to **${nickname}**.` : `Nickname for **${target.tag}** reset.`).catch(() => {});
    void logModAction(guild, {
      action: 'Nickname',
      moderator: `${author} (\`${author.id}\`)`,
      target: `${target.tag} (\`${target.id}\`)`,
      detail: nickname || '(reset)',
      color: COLORS.BRAND,
    });
    return true;
  }

  return false;
}

module.exports = {
  DEFAULT_PREFIX,
  resolveGuildPrefix,
  parsePrefixCommand,
  handlePrefixCommand,
};
