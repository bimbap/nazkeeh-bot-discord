'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { config } = require('../config');
const {
  addWarning,
  claimDailyXp,
  createReminder,
  createTempBan,
  getEarnedLevelRoles,
  getGameLeaderboard,
  getMarriage,
  getReputation,
  getSelfRoles,
  getTag,
  getTags,
  getUserGameStats,
  getUserLevel,
  getWarningCount,
  giveReputation,
  setAfk,
  setCommandPrefix,
} = require('../db/repository');
const { computeUserBadges } = require('../features/badges');
const {
  buildConnect4Payload,
  buildHangmanPayload,
  buildMinesweeperPayload,
  buildNumberGuessPayload,
  buildScramblePayload,
  buildTicTacToePayload,
  buildTriviaPayload,
  buildTrueFalsePayload,
  buildWyrPayload,
  createConnect4,
  createHangman,
  createMinesweeper,
  createNumberGuess,
  createScramble,
  createTicTacToe,
  createTrivia,
  createTrueFalse,
  createWyr,
} = require('../features/games');
const { buildColorContainer, EIGHT_BALL_ANSWERS } = require('../commands/fun');
const { buildSelfRoleSelect } = require('../commands/roles');
const { buildBotContainer, buildBotMenu } = require('../commands/bot');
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
const {
  buildLiveNowPlayingPayload,
  buildMusicSearchComponents,
  buildMusicSearchContainer,
  createSearchSession,
} = require('../features/musicUi');
const {
  buildLyricsPayload,
  createLyricsSession,
  fetchLyrics,
} = require('../features/lyrics');
const {
  TTS_VOICES,
  getTtsSession,
  resetTtsToAutoVc,
  setTtsTempChannel,
  speakInVoice,
  stopTtsSession,
  unbindTtsTempChannel,
} = require('../features/tts');
const { getDeletedSnipe, getEditedSnipe } = require('../features/snipe');
const {
  enqueue,
  getQueue,
  isDirectUrl,
  joinVoice,
  leaveVoice,
  moveTrackToTop,
  removeTrack,
  searchTracks,
  setLoop,
  setNowPlayingMessage,
  setVolume,
  shuffle,
  skip,
  syncNowPlayingMessage,
  toggleAutoplay,
  togglePause,
} = require('../music/manager');
const { invalidateChatterCache } = require('../social/cache');
const { logModAction } = require('../features/auditLog');
const { checkModHierarchy } = require('../utils/permissions');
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

  if (command === 'bot' || command === 'about') {
    const allowedViews = new Set(['about', 'stats', 'features', 'changelog']);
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
    if (result.leveledUp && message.member) {
      const rewards = await getEarnedLevelRoles(guild.id, result.level);
      for (const reward of rewards) {
        if (!message.member.roles.cache.has(reward.roleId)) {
          await message.member.roles.add(reward.roleId, `Reached level ${result.level}`).catch(() => {});
        }
      }
    }
    const container = buildContainer({
      color: COLORS.GOLD,
      header: '## Daily Claimed',
      sections: [`**+${result.rewardXp} XP** · Streak \`${result.streak}d\` · Lv \`${result.level}\` · \`${result.xp.toLocaleString()} XP\``],
      footer: 'Streak bonus caps at +275 XP',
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

  if (command === '8ball') {
    if (!rawArgs) {
      await message.reply(`Usage: \`${prefix}8ball <question>\``).catch(() => {});
      return true;
    }
    const answer = EIGHT_BALL_ANSWERS[Math.floor(Math.random() * EIGHT_BALL_ANSWERS.length)];
    await message.reply({ content: `**Q** ${rawArgs.slice(0, 200)}\n**A** ${answer}`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (command === 'flip' || command === 'coinflip') {
    await message.reply({ content: Math.random() < 0.5 ? 'Heads' : 'Tails', allowedMentions: { repliedUser: false } }).catch(() => {});
    return true;
  }

  if (command === 'color') {
    await message.reply({ ...v2Payload({ container: buildColorContainer(args[0]) }), allowedMentions: { repliedUser: false } }).catch(() => {});
    return true;
  }

  // --- Mini-Games Prefix Parity ---
  if (['game', 'ttt', 'hangman', 'scramble', 'trivia', 'tf', 'wyr'].includes(command)) {
    const sub = command === 'game' ? (args[0] || '').toLowerCase() : command;
    const subArg = command === 'game' ? args[1] : args[0];
    const hk = channel.id || guild.id;

    if (!sub || sub === 'list' || sub === 'help') {
      const container = buildContainer({
        color: COLORS.BRAND,
        header: '## Mini-Games (9 Games + Streaks)',
        sections: [
          `\`${prefix}game trivia [category]\` — 110+ Quiz questions\n` +
          `\`${prefix}game tf\` — 50+ True or False\n` +
          `\`${prefix}game scramble\` — 120+ Word Scramble\n` +
          `\`${prefix}game hangman\` — 120+ Hangman w/ hints\n` +
          `\`${prefix}game guess\` — Number Guess (1–100)\n` +
          `\`${prefix}game wyr\` — 60+ Would You Rather\n` +
          `\`${prefix}game tictactoe [@user]\` — Tic-Tac-Toe\n` +
          `\`${prefix}game connect4 <@user>\` — Connect 4 PvP\n` +
          `\`${prefix}game minesweeper [3-7]\` — Solo 4×4 Minesweeper\n` +
          `\`${prefix}game stats [@user]\` · \`${prefix}game lb [game]\``,
        ],
      });
      await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }

    if (sub === 'connect4' || sub === 'c4') {
      const opp = await resolveTargetUser(message, subArg);
      if (!opp || opp.bot || opp.id === author.id) {
        await message.reply(`Usage: \`${prefix}game connect4 <@user>\` (must be another human member).`).catch(() => {});
        return true;
      }
      await message.reply(buildConnect4Payload(createConnect4(author.id, opp.id))).catch(() => {});
      return true;
    }

    if (sub === 'tictactoe' || sub === 'ttt') {
      const opp = subArg ? await resolveTargetUser(message, subArg) : null;
      if (opp && (opp.bot || opp.id === author.id)) {
        await message.reply(`Pick another human member, or run \`${prefix}game tictactoe\` to play vs Bot.`).catch(() => {});
        return true;
      }
      await message.reply(buildTicTacToePayload(createTicTacToe(author.id, opp ? opp.id : null))).catch(() => {});
      return true;
    }

    if (sub === 'minesweeper' || sub === 'ms') {
      const mines = Math.min(7, Math.max(3, Number.parseInt(subArg, 10) || 4));
      await message.reply(buildMinesweeperPayload(createMinesweeper(author.id, mines))).catch(() => {});
      return true;
    }

    if (sub === 'hangman' || sub === 'hm') {
      await message.reply(buildHangmanPayload(createHangman(author.id, hk))).catch(() => {});
      return true;
    }

    if (sub === 'scramble' || sub === 'scr') {
      await message.reply(buildScramblePayload(createScramble(author.id, hk))).catch(() => {});
      return true;
    }

    if (sub === 'trivia') {
      await message.reply(buildTriviaPayload(createTrivia(author.id, subArg || 'all', hk))).catch(() => {});
      return true;
    }

    if (sub === 'tf' || sub === 'truefalse') {
      await message.reply(buildTrueFalsePayload(createTrueFalse(author.id, hk))).catch(() => {});
      return true;
    }

    if (sub === 'guess') {
      await message.reply(buildNumberGuessPayload(createNumberGuess(author.id))).catch(() => {});
      return true;
    }

    if (sub === 'wyr') {
      await message.reply(buildWyrPayload(createWyr(hk))).catch(() => {});
      return true;
    }

    if (sub === 'stats') {
      const target = subArg ? await resolveTargetUser(message, subArg) : author;
      if (!target) {
        await message.reply(`Usage: \`${prefix}game stats [@user]\``).catch(() => {});
        return true;
      }
      const rows = await getUserGameStats(guild.id, target.id);
      const container = buildContainer({
        color: COLORS.GOLD,
        header: `## ${target.username} — Game Stats`,
        sections: [
          rows.length === 0
            ? 'No games played yet.'
            : rows.map((r) => `**${r.gameType}:** \`${r.wins}W / ${r.losses}L\` · Streak \`${r.currentStreak}\` (Best \`${r.bestStreak}\`)`).join('\n'),
        ],
      });
      await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }

    if (sub === 'lb' || sub === 'leaderboard') {
      const filter = (subArg || 'all').toLowerCase();
      const rows = await getGameLeaderboard(guild.id, filter, 10);
      const container = buildContainer({
        color: COLORS.GOLD,
        header: `## Game Leaderboard · ${filter}`,
        sections: [
          rows.length === 0
            ? 'No wins recorded yet.'
            : rows.map((r, i) => `\`${String(i + 1).padStart(2, '0')}\` <@${r.userId}> — \`${r.wins}W\` · Best Streak \`${r.bestStreak}\``).join('\n'),
        ],
      });
      await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }

    await message.reply(`Unknown game \`${sub}\`. Run \`${prefix}game\` to see available games.`).catch(() => {});
    return true;
  }

  // --- Social Prefix Parity ---
  if (command === 'rep') {
    const target = await resolveTargetUser(message, args[0]);
    if (!target || target.bot || target.id === author.id) {
      await message.reply(`Usage: \`${prefix}rep <@user>\` (another human member).`).catch(() => {});
      return true;
    }
    const res = await giveReputation(guild.id, author.id, target.id);
    if (!res.ok) {
      await message.reply({
        content: `Your rep is on cooldown. Try again <t:${Math.ceil(res.retryAtMs / 1000)}:R>.`,
        allowedMentions: { parse: [], repliedUser: false },
      }).catch(() => {});
      return true;
    }
    await message.reply({
      content: `${author} gave **+1 Rep** to ${target} (Total: \`${res.repCount}\`).`,
      allowedMentions: { parse: [], repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'badges') {
    const target = args[0] ? await resolveTargetUser(message, args[0]) : author;
    if (!target) {
      await message.reply(`Usage: \`${prefix}badges [@user]\``).catch(() => {});
      return true;
    }
    const [stats, rep, marriage, member] = await Promise.all([
      getUserLevel(guild.id, target.id),
      getReputation(guild.id, target.id),
      getMarriage(guild.id, target.id),
      guild.members.fetch(target.id).catch(() => null),
    ]);
    const badges = computeUserBadges({
      stats,
      repCount: rep.repCount,
      marriage,
      joinedTimestamp: member?.joinedTimestamp || null,
    });
    const container = buildContainer({
      color: COLORS.GOLD,
      header: `## ${target.username} — Badges (${badges.length})`,
      thumbnailUrl: target.displayAvatarURL({ size: 256 }),
      sections: [badges.map((b) => `\`${b.label}\` — ${b.detail}`).join('\n')],
    });
    await message.reply({ ...v2Payload({ container }), allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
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

  // --- Voice Join / Leave ---
  if (command === 'join' || command === 'connect') {
    const mentioned = message.mentions.channels.first();
    const byId = args[0] ? guild.channels.cache.get(args[0].replace(/[<#>]/g, '')) : null;
    const candidate = mentioned?.isVoiceBased?.()
      ? mentioned
      : byId?.isVoiceBased?.()
        ? byId
        : message.member?.voice?.channel;
    if (!candidate) {
      await message.reply('Join a voice channel first.').catch(() => {});
      return true;
    }
    const res = await joinVoice(guild, candidate, channel);
    if (!res.ok) {
      await message.reply(res.error).catch(() => {});
      return true;
    }
    await message.reply(
      res.alreadyConnected
        ? `Already connected to ${candidate}.`
        : `Joined ${candidate}. Auto-TTS is ready in VC chat, or use \`${prefix}play\`.`
    ).catch(() => {});
    return true;
  }

  if (command === 'leave' || command === 'dc' || command === 'disconnect') {
    const botVoiceId = guild.members.me?.voice?.channelId;
    const userVoiceId = message.member?.voice?.channelId;
    const canMove = Boolean(message.member?.permissions?.has(PermissionFlagsBits.MoveMembers));
    if (botVoiceId && userVoiceId !== botVoiceId && !canMove) {
      await message.reply(`Join <#${botVoiceId}> to disconnect the bot.`).catch(() => {});
      return true;
    }
    const left = leaveVoice(guild.id);
    await message.reply(left ? 'Disconnected from voice.' : 'Not in a voice channel.').catch(() => {});
    return true;
  }

  // --- Music Commands ---
  if (command === 'play' || command === 'p' || command === 'search') {
    if (!rawArgs) {
      await message.reply(`Isi judul atau URL lagu dulu, contoh: \`${prefix}play RADWIMPS Yuzutsu\``).catch(() => {});
      return true;
    }
    const voiceChannel = message.member?.voice?.channel;
    if (!voiceChannel) {
      await message.reply('Join a voice channel first.').catch(() => {});
      return true;
    }
    const existingQueue = getQueue(guild.id);
    const botVoiceId = guild.members.me?.voice?.channelId;
    if (existingQueue && botVoiceId && voiceChannel.id !== botVoiceId) {
      await message.reply(`Join the same voice channel as the bot (<#${botVoiceId}>) to queue music.`).catch(() => {});
      return true;
    }
    try {
      if (command !== 'search' && isDirectUrl(rawArgs)) {
        const result = await enqueue(guild, voiceChannel, channel, rawArgs, author.tag);
        const queue = getQueue(guild.id);
        const paused = queue?.player?.state?.status === 'paused';
        const payload = buildLiveNowPlayingPayload({
          queue,
          guild,
          paused,
          addedTrack: result.startedImmediately ? null : result.track,
          addedPosition: result.position,
          addedCount: result.addedCount || 1,
          playlistName: result.playlistName || null,
        });
        if (queue?.persistentCardMessage) {
          await syncNowPlayingMessage(guild.id, payload);
          await message.reply({
            content: (result.addedCount || 1) > 1
              ? `Queued \`${result.addedCount}\` track(s) from **${result.playlistName || 'Playlist'}** in <#${queue.persistentCardMessage.channelId}>.`
              : result.startedImmediately
                ? `Now playing **${result.track.title}** in <#${queue.persistentCardMessage.channelId}>.`
                : `Queued \`#${result.position}\` — **${result.track.title}** in <#${queue.persistentCardMessage.channelId}>.`,
            allowedMentions: { repliedUser: false },
          }).catch(() => {});
          return true;
        }
        const sent = await message.reply({
          ...payload,
          allowedMentions: { repliedUser: false },
        }).catch(() => null);
        if (sent) setNowPlayingMessage(guild.id, sent);
        return true;
      }

      await channel.sendTyping().catch(() => {});
      const tracks = await searchTracks(rawArgs, author.tag, 25);
      const sessionId = createSearchSession({
        ownerId: author.id,
        guildId: guild.id,
        query: rawArgs,
        tracks,
      });
      await message.reply({
        ...v2Payload({
          container: buildMusicSearchContainer(rawArgs, tracks, 0),
          actionRows: buildMusicSearchComponents(sessionId, tracks, 0),
        }),
        allowedMentions: { repliedUser: false },
      }).catch(() => {});
    } catch (error) {
      await message.reply(`Unable to play track: ${error.message}`).catch(() => {});
    }
    return true;
  }

  if (['pause', 'skip', 's', 'stop', 'shuffle', 'vol', 'volume', 'loop', 'autoplay', 'ap', 'move', 'top', 'remove', 'rm'].includes(command)) {
    if (!canControlMusic(message)) {
      await message.reply('Join the same voice channel as the bot to control playback.').catch(() => {});
      return true;
    }
    if (command === 'pause') {
      const state = togglePause(guild.id);
      await message.reply(state === 'paused' ? 'Paused.' : state === 'resumed' ? 'Resumed.' : 'Nothing playing.').catch(() => {});
      return true;
    }
    if (command === 'skip' || command === 's') {
      const skipped = skip(guild.id);
      await message.reply(skipped ? `Skipped **${skipped.title}**.` : 'Nothing playing.').catch(() => {});
      return true;
    }
    if (command === 'stop') {
      const stopped = leaveVoice(guild.id);
      await message.reply(stopped ? 'Stopped and disconnected.' : 'Not in a voice channel.').catch(() => {});
      return true;
    }
    if (command === 'shuffle') {
      const count = shuffle(guild.id);
      await message.reply(count === null ? 'No active queue.' : count === 0 ? 'Need at least 2 upcoming tracks.' : `Shuffled \`${count}\` track(s).`).catch(() => {});
      return true;
    }
    if (command === 'vol' || command === 'volume') {
      const queue = getQueue(guild.id);
      if (!queue) {
        await message.reply('No active session.').catch(() => {});
        return true;
      }
      const vol = Number.parseInt(args[0], 10);
      if (!Number.isFinite(vol)) {
        await message.reply(`Volume: \`${queue.volume ?? 50}%\``).catch(() => {});
        return true;
      }
      const updated = setVolume(guild.id, Math.max(1, Math.min(150, vol)));
      await message.reply(`Volume set to \`${updated}%\`.`).catch(() => {});
      return true;
    }
    if (command === 'loop') {
      const mode = (args[0] || '').toLowerCase();
      if (!['off', 'track', 'queue'].includes(mode)) {
        await message.reply(`Usage: \`${prefix}loop <off|track|queue>\``).catch(() => {});
        return true;
      }
      const updated = setLoop(guild.id, mode);
      await message.reply(updated ? `Loop: \`${updated.toUpperCase()}\`` : 'No active session.').catch(() => {});
      return true;
    }
    if (command === 'autoplay' || command === 'ap') {
      const arg = (args[0] || '').toLowerCase();
      const explicit = arg === 'on' ? true : arg === 'off' ? false : null;
      const next = toggleAutoplay(guild.id, explicit);
      await message.reply(next === null ? 'No active session.' : `Autoplay: \`${next ? 'ON' : 'OFF'}\``).catch(() => {});
      return true;
    }
    if (command === 'move' || command === 'top') {
      const pos = Number.parseInt(args[0], 10);
      if (!Number.isFinite(pos) || pos < 2) {
        await message.reply(`Usage: \`${prefix}move <position>=2>\``).catch(() => {});
        return true;
      }
      const moved = moveTrackToTop(guild.id, pos);
      await message.reply(moved ? `Moved **${moved.title}** to \`#1\`.` : `Invalid position \`#${pos}\`.`).catch(() => {});
      return true;
    }
    if (command === 'remove' || command === 'rm') {
      const pos = Number.parseInt(args[0], 10);
      if (!Number.isFinite(pos) || pos < 1) {
        await message.reply(`Usage: \`${prefix}remove <position>=1>\``).catch(() => {});
        return true;
      }
      const removed = removeTrack(guild.id, pos);
      await message.reply(removed ? `Removed **${removed.title}** (\`#${pos}\`).` : `Invalid position \`#${pos}\`.`).catch(() => {});
      return true;
    }
  }

  if (command === 'tts' || command === 'speak') {
    const first = (args[0] || '').toLowerCase();
    if (!rawArgs) {
      await message.reply(`Usage: \`${prefix}tts <text>\`, \`${prefix}tts join\`, \`${prefix}tts channel [#ch|auto]\`, \`${prefix}tts unbind\`, or \`${prefix}tts stop\``).catch(() => {});
      return true;
    }
    if (first === 'join') {
      const targetVc = message.member?.voice?.channel;
      if (!targetVc) {
        await message.reply('Join a voice channel first.').catch(() => {});
        return true;
      }
      const res = await joinVoice(guild, targetVc, channel);
      if (!res.ok) {
        await message.reply(res.error).catch(() => {});
        return true;
      }
      await message.reply(
        res.alreadyConnected
          ? `Already connected to ${targetVc}. Type in VC chat for auto-TTS.`
          : `Joined ${targetVc}. Type in VC chat for auto-TTS, or use \`${prefix}tts channel #ch\` to move it.`
      ).catch(() => {});
      return true;
    }
    if (first === 'stop') {
      const stopped = stopTtsSession(guild.id);
      await message.reply(stopped ? 'TTS stopped and temporary channel unbound.' : 'No active TTS session.').catch(() => {});
      return true;
    }
    if (first === 'unbind') {
      const removed = unbindTtsTempChannel(guild.id);
      await message.reply(removed ? 'Temporary/auto-VC TTS unbound for this session.' : 'No TTS channel is currently bound.').catch(() => {});
      return true;
    }
    if (first === 'channel') {
      const subArg = (args[1] || '').toLowerCase();
      if (subArg === 'vc' || subArg === 'auto') {
        resetTtsToAutoVc(guild.id);
        await message.reply('TTS switched back to auto-follow the active Voice Channel text chat.').catch(() => {});
        return true;
      }
      const target =
        message.mentions.channels.first() ||
        (args[1] && guild.channels.cache.get(args[1].replace(/[<#>]/g, ''))) ||
        channel;
      setTtsTempChannel(guild.id, target.id);
      const session = getTtsSession(guild.id);
      await message.reply(`TTS moved directly to ${target} (**${TTS_VOICES[session.voiceKey].label}**). No unbind needed; auto-clears on leave.`).catch(() => {});
      return true;
    }
    const voiceChannel = message.member?.voice?.channel;
    if (!voiceChannel) {
      await message.reply('Join a voice channel first.').catch(() => {});
      return true;
    }
    const res = await speakInVoice({ guild, voiceChannel, text: rawArgs });
    if (!res.ok) {
      await message.reply(res.error).catch(() => {});
      return true;
    }
    if (res.deferred) {
      await message.react('🕒').catch(() => {});
      await message.reply({
        content: 'Queued for TTS — will be spoken automatically after music finishes.',
        allowedMentions: { parse: [], repliedUser: false },
      }).catch(() => {});
      return true;
    }
    await message.react('🗣️').catch(() => {});
    return true;
  }

  if (command === 'lyrics' || command === 'ly') {
    const queue = getQueue(guild.id);
    const searchTitle = rawArgs || queue?.current?.title;
    if (!searchTitle) {
      await message.reply(`Nothing is playing. Usage: \`${prefix}lyrics <song title>\``).catch(() => {});
      return true;
    }
    await channel.sendTyping().catch(() => {});
    const result = await fetchLyrics(searchTitle, rawArgs ? 0 : (queue?.current?.durationSec || 0));
    if (!result) {
      await message.reply(`No lyrics found for **${searchTitle}**.`).catch(() => {});
      return true;
    }
    const session = createLyricsSession({ ownerId: author.id, ...result });
    await message.reply({
      ...buildLyricsPayload(session),
      ephemeral: undefined,
      flags: require('../ui/v2').V2_FLAG,
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
    return true;
  }

  if (command === 'queue' || command === 'q' || command === 'np') {
    const queue = getQueue(guild.id);
    if (!queue || (!queue.current && queue.tracks.length === 0)) {
      await message.reply('Queue is empty.').catch(() => {});
      return true;
    }
    if (command === 'np') {
      const track = queue.current;
      if (!track) {
        await message.reply('Nothing is playing right now.').catch(() => {});
        return true;
      }
      const payload = buildLiveNowPlayingPayload({ queue, guild, track });
      if (queue.persistentCardMessage) {
        await syncNowPlayingMessage(guild.id, payload);
        await message.reply({
          content: `Updated player in <#${queue.persistentCardMessage.channelId}>.`,
          allowedMentions: { repliedUser: false },
        }).catch(() => {});
        return true;
      }
      const sent = await message.reply({
        ...payload,
        allowedMentions: { repliedUser: false },
      }).catch(() => null);
      if (sent) setNowPlayingMessage(guild.id, sent);
      return true;
    }
    const paused = queue.player?.state?.status === 'paused';
    const payload = buildLiveNowPlayingPayload({ queue, guild, paused });
    if (queue.persistentCardMessage) {
      await syncNowPlayingMessage(guild.id, payload);
      await message.reply({
        content: `Updated player in <#${queue.persistentCardMessage.channelId}>.`,
        allowedMentions: { repliedUser: false },
      }).catch(() => {});
      return true;
    }
    const sent = await message.reply({
      ...payload,
      allowedMentions: { repliedUser: false },
    }).catch(() => null);
    if (sent) setNowPlayingMessage(guild.id, sent);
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
    if (notice) setTimeout(() => notice.delete().catch(() => {}), 5000);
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
    await channel.send(v2Payload({ container })).catch(() => {});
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
      content: 'Use `/mod warn-list` to view warnings privately.',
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
    await channel.send(v2Payload({ container })).catch(() => {});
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
