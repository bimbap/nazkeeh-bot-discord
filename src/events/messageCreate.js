'use strict';

const { PermissionFlagsBits, Events } = require('discord.js');
const { config } = require('../config');
const {
  addXp,
  clearAfk,
  getAfkUsers,
  isXpChannelIgnored,
} = require('../db/repository');
const {
  getCachedCustomReplies,
  getCachedGuildSettings,
} = require('../social/cache');
const {
  findMatchingCustomReply,
  generateAmbientReply,
  generateMentionReply,
  matchesAmbientGreeting,
} = require('../social/persona');
const {
  classifyForbiddenChatRequest,
  containsUnsafeForApi,
  generateAiReply,
  getGenderDeflectionReply,
  getHeavyDeflectionReply,
  isGenderQuestion,
  isHeavyRequest,
} = require('../social/aiChatter');
const { enqueueAiTask } = require('../social/aiQueue');
const { handlePrefixCommand } = require('../prefix/router');
const { enforceAutomod } = require('../features/automod');
const { handleCountingMessage } = require('../features/counting');
const { handleWordchainMessage } = require('../features/wordchain');
const { handleMusicRequestMessage } = require('../features/musicRequestChannel');
const { handleTtsChannelMessage } = require('../features/tts');
const { handleStaffOrderMessage, isStaffOrderTrigger } = require('../features/staffCommands');
const { resolveHolidayChat } = require('../features/holidays');
const { isLogChannelOrIgnored, logHoneypotTrigger, logModAction } = require('../features/auditLog');
const { cacheMessage } = require('../features/messageCache');
const { processHighlights, recordChannelActivity } = require('../features/highlights');
const {
  calculateChatXp,
  getEffectiveXpMultiplier,
  sendLevelUpAnnouncement,
  syncMemberLevelRoles,
} = require('../features/leveling');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

const xpCooldowns = new Map();
const ggCooldowns = new Map();
const mentionCooldowns = new Map();
const customReplyCooldowns = new Map();
const ambientUserCooldowns = new Map();
const ambientChannelCooldowns = new Map();

const MAX_COOLDOWN_ENTRIES = 10000;
const MENTION_COOLDOWN_MS = 6_000;
const CUSTOM_REPLY_COOLDOWN_MS = 20_000;
const AMBIENT_USER_COOLDOWN_MS = 12_000;
const AMBIENT_CHANNEL_BURST_MS = 5_000;
const GG_COOLDOWN_MS = 5 * 60_000;

function pruneMap(map, now, maxSize = MAX_COOLDOWN_ENTRIES) {
  if (map.size <= maxSize) return;
  for (const [key, expiresAt] of map.entries()) {
    if (expiresAt <= now) map.delete(key);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function handleAfk(message) {
  const removed = await clearAfk(message.guild.id, message.author.id);
  if (removed) {
    await message.reply({
      content: `Welcome back ${message.author}! Status AFK kamu sudah dicabut.`,
      allowedMentions: { repliedUser: false },
    }).catch(() => {});
  }

  const mentionedIds = [
    ...new Set(
      [...message.mentions.users.values()]
        .filter((u) => !u.bot && u.id !== message.author.id)
        .map((u) => u.id)
    ),
  ];
  if (mentionedIds.length === 0) return;

  const afkRows = await getAfkUsers(message.guild.id, mentionedIds);
  if (afkRows.length === 0) return;

  const lines = afkRows.map((row) => {
    const sinceTs = Math.floor(new Date(row.set_at).getTime() / 1000);
    return `• <@${row.user_id}> sedang AFK (<t:${sinceTs}:R>): **${row.reason}**`;
  });

  await message.reply({
    content: lines.join('\n'),
    allowedMentions: { parse: [], repliedUser: false },
  }).catch(() => {});
}

function isBotAddressed(message) {
  const botId = message?.client?.user?.id;
  if (!botId || message.mentions?.everyone) return { addressed: false, isDirectMention: false, isReplyToBot: false };

  const isDirectMention = Boolean(message.mentions?.has?.(message.client.user));
  const refId = message.reference?.messageId;
  const isReplyToBot =
    Boolean(refId) &&
    (
      message.mentions?.repliedUser?.id === botId ||
      message.channel?.messages?.cache?.get(refId)?.author?.id === botId
    );

  return { addressed: isDirectMention || isReplyToBot, isDirectMention, isReplyToBot };
}

async function handleChatter(message, now, settings) {
  if (settings?.chatter_enabled === false) return;

  const { addressed, isDirectMention } = isBotAddressed(message);
  if (addressed) {
    if (!isDirectMention && !String(message.content || '').trim()) return;

    const mKey = `${message.guild.id}:${message.author.id}`;
    if (now < (mentionCooldowns.get(mKey) || 0)) return;

    const mode = ['santai', 'campur'].includes(settings?.chatter_mode) ? settings.chatter_mode : 'tongkrongan';
    const modeSwitchedAtMs = settings?.chatter_mode_switched_at
      ? new Date(settings.chatter_mode_switched_at).getTime()
      : 0;
    const stripped = String(message.content || '').replace(/<@!?\d+>/g, '').trim();
    if (addressed && isStaffOrderTrigger(stripped)) {
      const handled = await handleStaffOrderMessage(message, stripped);
      if (handled) return;
    }
    const isStaff = Boolean(
      message.member?.permissions?.has(PermissionFlagsBits.ManageGuild) ||
      message.member?.permissions?.has(PermissionFlagsBits.ModerateMembers) ||
      message.member?.permissions?.has(PermissionFlagsBits.Administrator)
    );
    const forbidden = classifyForbiddenChatRequest(stripped, { isStaff });
    const aiChannelAllowed = !settings?.ai_chatter_channel_id || settings.ai_chatter_channel_id === message.channel.id;
    const willCallAi = Boolean(
      config.geminiApiKey &&
      settings?.ai_chatter_enabled !== false &&
      aiChannelAllowed &&
      stripped.length > 0 &&
      !containsUnsafeForApi(stripped)
    );
    let replyText = null;

    if (forbidden.blocked) {
      mentionCooldowns.set(mKey, now + MENTION_COOLDOWN_MS);
      pruneMap(mentionCooldowns, now, 5000);
      replyText = forbidden.reply;
    } else if (isGenderQuestion(stripped)) {
      mentionCooldowns.set(mKey, now + MENTION_COOLDOWN_MS);
      pruneMap(mentionCooldowns, now, 5000);
      replyText = getGenderDeflectionReply(stripped, mode);
    } else if (resolveHolidayChat(stripped, { mode })?.exactCountdown) {
      mentionCooldowns.set(mKey, now + MENTION_COOLDOWN_MS);
      pruneMap(mentionCooldowns, now, 5000);
      replyText = resolveHolidayChat(stripped, { mode }).reply;
    } else if (willCallAi && isHeavyRequest(stripped)) {
      mentionCooldowns.set(mKey, now + MENTION_COOLDOWN_MS);
      pruneMap(mentionCooldowns, now, 5000);
      replyText = getHeavyDeflectionReply(stripped, mode);
    } else if (willCallAi) {
      mentionCooldowns.set(mKey, now + MENTION_COOLDOWN_MS);
      pruneMap(mentionCooldowns, now, 5000);
      let reactPromise = null;
      const queued = await enqueueAiTask({
        guildId: message.guild.id,
        userId: message.author.id,
        onQueued: () => {
          reactPromise = message.react('⏳').catch(() => null);
        },
        onStart: () => {
          message.channel.sendTyping().catch(() => {});
        },
        run: () =>
          generateAiReply({
            message,
            botName: message.client.user?.username || 'Nazkeeh Guard',
            mode,
            modeSwitchedAtMs,
          }),
      });
      if (reactPromise) {
        const reactObj = await reactPromise;
        if (reactObj) {
          await reactObj.users.remove(message.client.user.id).catch(() => {});
        } else {
          await message.reactions.cache.get('⏳')?.users.remove(message.client.user.id).catch(() => {});
        }
      }
      if (queued.status === 'user_pending') return;
      if (queued.status === 'full' || queued.status === 'expired') {
        replyText = generateMentionReply(message.content, {
          channelId: message.channel.id,
          mode,
        });
        if (!replyText) {
          replyText = mode === 'santai'
            ? 'Bentar ya, lagi rame yang manggil — coba tag lagi sebentar lagi!'
            : 'Sabar bro lagi antri nih, tag lagi bentar ya.';
        }
      } else {
        replyText = queued.result;
        if (!replyText) {
          replyText = generateMentionReply(message.content, {
            channelId: message.channel.id,
            mode,
          });
        }
      }
      if (!replyText) return;
    } else {
      replyText = generateMentionReply(message.content, {
        channelId: message.channel.id,
        mode,
      });
      if (!replyText) return;
      mentionCooldowns.set(mKey, now + MENTION_COOLDOWN_MS);
      pruneMap(mentionCooldowns, now, 5000);
      await message.channel.sendTyping().catch(() => {});
      await sleep(350);
    }

    await message.reply({
      content: replyText,
      allowedMentions: { parse: [], repliedUser: true },
    }).catch(() => {});
    return;
  }

  if (/\bgood bot\b/i.test(message.content)) {
    await message.react('❤️').catch(() => {});
  }

  // Ambient greetings (e.g. "Halo", "halo dunia", "pagi semua", "Hello world", "Punten", "Assalamualaikum wr wb")
  if (settings?.ambient_chatter_enabled !== false) {
    const aUserKey = `${message.guild.id}:${message.author.id}`;
    const aChanKey = message.channel.id;
    const userReady = now >= (ambientUserCooldowns.get(aUserKey) || 0);
    const chanReady = now >= (ambientChannelCooldowns.get(aChanKey) || 0);
    if (userReady && chanReady && matchesAmbientGreeting(message.content)) {
      ambientUserCooldowns.set(aUserKey, now + AMBIENT_USER_COOLDOWN_MS);
      ambientChannelCooldowns.set(aChanKey, now + AMBIENT_CHANNEL_BURST_MS);
      pruneMap(ambientUserCooldowns, now, 5000);
      pruneMap(ambientChannelCooldowns, now, 2000);

      const mode = ['santai', 'campur'].includes(settings?.chatter_mode) ? settings.chatter_mode : 'tongkrongan';
      const modeSwitchedAtMs = settings?.chatter_mode_switched_at
        ? new Date(settings.chatter_mode_switched_at).getTime()
        : 0;
      let replyText = null;
      const ambientAiAllowed = !settings?.ai_chatter_channel_id || settings.ai_chatter_channel_id === message.channel.id;
      if (config.geminiApiKey && settings?.ai_chatter_enabled !== false && ambientAiAllowed && !containsUnsafeForApi(message.content)) {
        const ambientQueued = await enqueueAiTask({
          guildId: message.guild.id,
          userId: message.author.id,
          onlyIfIdle: true,
          onStart: () => {
            message.channel.sendTyping().catch(() => {});
          },
          run: () =>
            generateAiReply({
              message,
              botName: message.client.user?.username || 'Nazkeeh Guard',
              mode,
              isAmbientGreeting: true,
              modeSwitchedAtMs,
            }),
        });
        if (ambientQueued.status === 'ok' && ambientQueued.result) {
          replyText = ambientQueued.result;
        }
      }
      if (!replyText) {
        replyText = generateAmbientReply(message.content, `${message.author}`, message.channel.id, mode);
      }
      if (replyText) {
        await message.reply({
          content: replyText,
          allowedMentions: { parse: [], repliedUser: true },
        }).catch(() => {});
        return;
      }
    }
  }

  // Server-configured custom triggers (text or Components V2 image card)
  const cKey = message.channel.id;
  if (now < (customReplyCooldowns.get(cKey) || 0)) return;

  const customReplies = await getCachedCustomReplies(message.guild.id);
  const matched = findMatchingCustomReply(message.content, customReplies);
  if (!matched) return;

  customReplyCooldowns.set(cKey, now + CUSTOM_REPLY_COOLDOWN_MS);
  pruneMap(customReplyCooldowns, now, 2000);

  if (matched.imageUrl) {
    const container = buildContainer({
      color: COLORS.BRAND,
      sections: [matched.replyText],
      mediaUrl: matched.imageUrl,
    });
    await message.reply({
      ...v2Payload({ container }),
      allowedMentions: { parse: [], repliedUser: false },
    }).catch(() => {});
    return;
  }

  await message.reply({
    content: matched.replyText,
    allowedMentions: { parse: [], repliedUser: false },
  }).catch(() => {});
}

async function announceLevelUpIfNeeded(message, result, settings = null) {
  if (!result?.leveledUp) return;

  const { added: unlockedRoles } = await syncMemberLevelRoles(
    message.guild,
    message.member,
    result.level,
    { reason: `Reached level ${result.level}` }
  );

  await sendLevelUpAnnouncement({
    guild: message.guild,
    user: message.author,
    member: message.member,
    level: result.level,
    fallbackChannel: message.channel,
    settings,
    unlockedRoles,
  });
}

async function handleXp(message, now, settings) {
  const cooldownKey = `${message.guild.id}:${message.author.id}`;
  if (now < (xpCooldowns.get(cooldownKey) || 0)) return;

  const ignored = await isXpChannelIgnored(message.guild.id, message.channel.id);
  if (ignored) return;

  xpCooldowns.set(cooldownKey, now + config.xpCooldownMs);
  pruneMap(xpCooldowns, now);

  const wibDay = new Date(now + 7 * 3600_000).getUTCDay();
  const isWeekend = wibDay === 0 || wibDay === 6;
  const mult = getEffectiveXpMultiplier(settings, isWeekend, now);
  const deltaXp = calculateChatXp({
    content: message.content || '',
    hasAttachment: (message.attachments?.size || 0) > 0,
    hasSticker: (message.stickers?.size || 0) > 0,
    multiplier: mult,
  });

  const result = await addXp(message.guild.id, message.author.id, deltaXp);
  await announceLevelUpIfNeeded(message, result, settings);
}

async function handleGgRewards(message, now, settings) {
  if (!settings?.gg_rewards_enabled) return;
  if (!/\b(gg|ggwp|good\s+game)\b/i.test(message.content || '')) return;

  const key = `${message.guild.id}:${message.author.id}`;
  if (now < (ggCooldowns.get(key) || 0)) return;

  const ignored = await isXpChannelIgnored(message.guild.id, message.channel.id);
  if (ignored) return;

  ggCooldowns.set(key, now + GG_COOLDOWN_MS);
  pruneMap(ggCooldowns, now);

  const wibDay = new Date(now + 7 * 3600_000).getUTCDay();
  const isWeekend = wibDay === 0 || wibDay === 6;
  const mult = getEffectiveXpMultiplier(settings, isWeekend, now);
  const result = await addXp(message.guild.id, message.author.id, Math.max(1, Math.round(25 * mult)), { countMessage: false });
  await message.react('🎉').catch(() => {});
  await announceLevelUpIfNeeded(message, result, settings);
}

module.exports = {
  name: Events.MessageCreate,
  isBotAddressed,

  async execute(message) {
    if (!message.guild) return;
    if (message.author.bot) {
      const s = await getCachedGuildSettings(message.guild.id).catch(() => null);
      if (!isLogChannelOrIgnored(s, message.channel.id)) {
        cacheMessage(message);
      }
      return;
    }
    const now = Date.now();

    try {
      await handleAfk(message);
    } catch (error) {
      console.error('[afk] Failed to process AFK:', error.message);
    }

    let settings = null;
    try {
      settings = await getCachedGuildSettings(message.guild.id);
      if (!isLogChannelOrIgnored(settings, message.channel.id)) {
        cacheMessage(message);
      }

      // Honeypot trap channel (opt-in; skips staff)
      if (settings?.honeypot_channel_id && message.channel.id === settings.honeypot_channel_id) {
        const perms = message.member?.permissions;
        const isStaff =
          perms?.has(PermissionFlagsBits.Administrator) ||
          perms?.has(PermissionFlagsBits.ManageMessages) ||
          perms?.has(PermissionFlagsBits.ModerateMembers);
        if (!isStaff) {
          await message.delete().catch(() => {});
          const action = settings.honeypot_action || 'timeout';
          if (action === 'ban' && message.member?.bannable) {
            await message.member.ban({ reason: 'Honeypot trap triggered', deleteMessageSeconds: 86400 }).catch(() => {});
          } else if (action === 'kick' && message.member?.kickable) {
            await message.member.kick('Honeypot trap triggered').catch(() => {});
          } else if (message.member?.moderatable) {
            await message.member.timeout(24 * 3600_000, 'Honeypot trap triggered').catch(() => {});
          }
          void logHoneypotTrigger(message.guild, {
            member: message.member,
            channel: message.channel,
            action,
          });
          return;
        }
      }

      // Counting game channel (opt-in)
      const counted = await handleCountingMessage(message, settings);
      if (counted) return;

      // Word Chain game channel (opt-in)
      const chained = await handleWordchainMessage(message, settings);
      if (chained) return;

      // Dedicated #music-request channel (opt-in)
      const musicRequested = await handleMusicRequestMessage(message, settings);
      if (musicRequested) return;

      // Temporary single-channel auto-TTS (in-memory only)
      const ttsSpoken = await handleTtsChannelMessage(message, settings);
      if (ttsSpoken) return;

      const blocked = await enforceAutomod(message, settings);
      if (blocked) return;
      recordChannelActivity(message.channel.id, message.author.id, now);
      const handled = await handlePrefixCommand(message, settings);
      if (handled) return;
      void processHighlights(message).catch((err) => {
        console.error('[highlights]', err.message);
      });
    } catch (error) {
      console.error('[prefix] Failed to handle prefix command:', error.message);
    }

    try {
      await handleChatter(message, now, settings);
    } catch (error) {
      console.error('[chatter] Failed to process message:', error.message);
    }

    try {
      await handleXp(message, now, settings);
      await handleGgRewards(message, now, settings);
    } catch (error) {
      console.error('[xp] Failed to award XP:', error.message);
    }
  },
};
