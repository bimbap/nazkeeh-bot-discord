'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { logModAction } = require('./auditLog');
const { COLORS } = require('../ui/v2');

const INVITE_REGEX = /(?:https?:\/\/)?(?:www\.)?(?:discord\.(?:gg|io|me|li)|discordapp\.com\/invite|discord\.com\/invite)\/[a-zA-Z0-9-]+/i;

function evaluateAutomod(message, settings) {
  if (!settings) return { triggered: false, rule: null, detail: null };
  const content = String(message?.content || '');
  if (!content) return { triggered: false, rule: null, detail: null };

  if (settings.automod_anti_invite && INVITE_REGEX.test(content)) {
    return { triggered: true, rule: 'Invite Link', detail: 'Discord invite link blocked' };
  }

  const maxMentions = Number(settings.automod_max_mentions) || 0;
  if (maxMentions > 0) {
    const userMentions = message.mentions?.users?.size || 0;
    const roleMentions = message.mentions?.roles?.size || 0;
    const total = userMentions + roleMentions;
    if (total > maxMentions) {
      return {
        triggered: true,
        rule: 'Mass Mention',
        detail: `${total} mentions (limit ${maxMentions})`,
      };
    }
  }

  const badWords = Array.isArray(settings.automod_bad_words) ? settings.automod_bad_words : [];
  if (badWords.length > 0) {
    const lower = content.toLowerCase();
    for (const raw of badWords) {
      const word = String(raw || '').trim().toLowerCase();
      if (!word) continue;
      if (lower.includes(word)) {
        return { triggered: true, rule: 'Blocked Word', detail: `Matched filter term` };
      }
    }
  }

  return { triggered: false, rule: null, detail: null };
}

async function enforceAutomod(message, settings) {
  if (!message.guild || message.author?.bot) return false;
  const perms = message.member?.permissions;
  if (
    perms?.has(PermissionFlagsBits.Administrator) ||
    perms?.has(PermissionFlagsBits.ManageMessages) ||
    perms?.has(PermissionFlagsBits.ModerateMembers)
  ) {
    return false;
  }

  const result = evaluateAutomod(message, settings);
  if (!result.triggered) return false;

  await message.delete().catch(() => {});
  const notice = await message.channel
    .send(`${message.author} — Message removed (${result.rule}).`)
    .catch(() => null);
  if (notice) setTimeout(() => notice.delete().catch(() => {}), 5000);

  void logModAction(message.guild, {
    action: `Auto-Mod · ${result.rule}`,
    moderator: 'Auto-Mod',
    target: `${message.author.tag} (\`${message.author.id}\`)`,
    detail: `${result.detail} in ${message.channel}`,
    color: COLORS.WARNING,
  });
  return true;
}

module.exports = {
  evaluateAutomod,
  enforceAutomod,
};
