'use strict';

const { getStarboardEntry, upsertStarboardEntry } = require('../db/repository');
const { getCachedGuildSettings } = require('../social/cache');
const { COLORS, buildContainer, v2Payload } = require('../ui/v2');

async function handleStarReaction(reaction) {
  if (reaction.emoji?.name !== '⭐') return;

  try {
    if (reaction.partial) await reaction.fetch().catch(() => null);
    const message = reaction.message;
    if (!message || !message.guild) return;
    if (message.partial) await message.fetch().catch(() => null);

    const settings = await getCachedGuildSettings(message.guild.id);
    if (!settings?.starboard_channel_id) return;
    if (message.channelId === settings.starboard_channel_id) return;

    const starChannel = message.guild.channels.cache.get(settings.starboard_channel_id);
    if (!starChannel || !starChannel.isTextBased()) return;

    const threshold = Math.max(1, Number(settings.starboard_threshold) || 3);
    const users = await reaction.users.fetch().catch(() => null);
    const count = users ? users.filter((u) => !u.bot).size : reaction.count || 0;

    const existing = await getStarboardEntry(message.guild.id, message.id);
    if (!existing && count < threshold) return;

    const image = message.attachments?.find((a) => a.contentType?.startsWith('image/'))?.url;
    const text = message.content ? message.content.slice(0, 1500) : '';
    const authorTag = message.author ? message.author.tag : 'Unknown';

    const container = buildContainer({
      color: COLORS.GOLD,
      header: `## ★ ${count} · ${authorTag}`,
      thumbnailUrl: message.author?.displayAvatarURL({ size: 128 }),
      sections: [
        [text, `[Jump to message](${message.url})`].filter(Boolean).join('\n\n'),
      ],
      mediaUrl: image || undefined,
      footer: `#${message.channel?.name || 'channel'}`,
    });

    if (existing) {
      const starMsg = await starChannel.messages.fetch(existing.starboard_message_id).catch(() => null);
      if (starMsg) {
        await starMsg.edit({
          ...v2Payload({ container }),
          allowedMentions: { parse: [] },
        }).catch(() => {});
        await upsertStarboardEntry({
          guildId: message.guild.id,
          sourceMessageId: message.id,
          sourceChannelId: message.channelId,
          starboardMessageId: starMsg.id,
          starCount: count,
        });
        return;
      }
    }

    if (count < threshold) return;
    const sent = await starChannel.send({
      ...v2Payload({ container }),
      allowedMentions: { parse: [] },
    });
    await upsertStarboardEntry({
      guildId: message.guild.id,
      sourceMessageId: message.id,
      sourceChannelId: message.channelId,
      starboardMessageId: sent.id,
      starCount: count,
    });
  } catch (error) {
    console.error('[starboard]', error.message);
  }
}

module.exports = {
  handleStarReaction,
};
