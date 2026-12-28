'use strict';

const { PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const {
  addAutomodBadWord,
  getGuildSettings,
  removeAutomodBadWord,
  setAutomodAntiInvite,
  setAutomodFlood,
  setAutomodMaxMentions,
} = require('../db/repository');
const { invalidateChatterCache } = require('../social/cache');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('automod')
    .setDescription('Configure lightweight auto-moderation filters.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub.setName('status').setDescription('Show current auto-mod settings.'))
    .addSubcommand((sub) =>
      sub
        .setName('invites')
        .setDescription('Block Discord invite links for non-staff.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('On or off.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('mentions')
        .setDescription('Max user/role mentions per message (0 disables).')
        .addIntegerOption((opt) => opt.setName('max').setDescription('Limit (0-20).').setMinValue(0).setMaxValue(20).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('spam')
        .setDescription('Configure rapid-message anti-spam (0 disables; off by default).')
        .addIntegerOption((opt) => opt.setName('limit').setDescription('Max msgs in window (0 disables, or 3-20).').setMinValue(0).setMaxValue(20).setRequired(true))
        .addIntegerOption((opt) => opt.setName('seconds').setDescription('Time window in seconds (2-30, default 5).').setMinValue(2).setMaxValue(30))
        .addIntegerOption((opt) => opt.setName('timeout_min').setDescription('Optional timeout in minutes (0-60, default 0).').setMinValue(0).setMaxValue(60))
    )
    .addSubcommand((sub) =>
      sub
        .setName('word-add')
        .setDescription('Add a blocked word or phrase.')
        .addStringOption((opt) => opt.setName('word').setDescription('Word to block.').setMaxLength(40).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('word-remove')
        .setDescription('Remove a blocked word.')
        .addStringOption((opt) => opt.setName('word').setDescription('Word to remove.').setRequired(true))
    ),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** permission.', flags: EPHEMERAL });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    if (sub === 'invites') {
      const enabled = interaction.options.getBoolean('enabled', true);
      await setAutomodAntiInvite(guildId, enabled);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Anti-invite filter: **${enabled ? 'On' : 'Off'}**.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'mentions') {
      const max = interaction.options.getInteger('max', true);
      await setAutomodMaxMentions(guildId, max);
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: max === 0 ? 'Mention limit disabled.' : `Max mentions set to \`${max}\`.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'spam') {
      const limit = interaction.options.getInteger('limit', true);
      if (limit > 0 && limit < 3) {
        await interaction.reply({
          content: 'Set `limit` to `0` to disable, or between `3` and `20`.',
          flags: EPHEMERAL,
        });
        return;
      }
      const seconds = interaction.options.getInteger('seconds') ?? 5;
      const timeoutMin = interaction.options.getInteger('timeout_min') ?? 0;
      const saved = await setAutomodFlood(guildId, limit, seconds, timeoutMin);
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: saved.automod_flood_limit === 0
          ? 'Anti-spam disabled.'
          : `Anti-spam enabled: \`${saved.automod_flood_limit}\` msgs / \`${saved.automod_flood_window_sec}s\`${saved.automod_flood_timeout_min > 0 ? ` · timeout \`${saved.automod_flood_timeout_min}m\`` : ''}.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'word-add') {
      const word = interaction.options.getString('word', true);
      try {
        const words = await addAutomodBadWord(guildId, word);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: `Added blocked term. Total: \`${words.length}/50\`.`, flags: EPHEMERAL });
      } catch (error) {
        await interaction.reply({ content: error.message, flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'word-remove') {
      const word = interaction.options.getString('word', true);
      const res = await removeAutomodBadWord(guildId, word);
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: res.removed ? 'Removed blocked term.' : 'Term not found.',
        flags: EPHEMERAL,
      });
      return;
    }

    await interaction.deferReply({ flags: EPHEMERAL });
    const settings = await getGuildSettings(guildId);
    const words = Array.isArray(settings?.automod_bad_words) ? settings.automod_bad_words : [];
    const maxMentions = Number(settings?.automod_max_mentions) || 0;
    const floodLimit = Number(settings?.automod_flood_limit) || 0;
    const floodWindow = Number(settings?.automod_flood_window_sec) || 5;
    const floodTimeout = Number(settings?.automod_flood_timeout_min) || 0;
    const floodLabel = floodLimit > 0
      ? `\`ON\` · \`${floodLimit}\` msgs / \`${floodWindow}s\`${floodTimeout > 0 ? ` · timeout \`${floodTimeout}m\`` : ''}`
      : '`OFF`';
    const container = buildContainer({
      color: COLORS.BRAND,
      header: '## Auto-Mod',
      sections: [
        `**Anti-Invite:** ${settings?.automod_anti_invite ? '`ON`' : '`OFF`'}\n**Max Mentions:** ${maxMentions > 0 ? `\`${maxMentions}\`` : '`OFF`'}\n**Anti-Spam:** ${floodLabel}\n**Blocked Words:** \`${words.length}/50\``,
        words.length > 0 ? words.map((w) => `\`${w}\``).join(' · ').slice(0, 3500) : 'No blocked words configured.',
      ],
      footer: 'Staff bypasses auto-mod automatically',
    });
    await interaction.editReply(v2Payload({ container, ephemeral: true }));
  },
};
