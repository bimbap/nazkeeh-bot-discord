'use strict';

const { PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const {
  addCustomReply,
  getCustomReplies,
  getGuildSettings,
  removeCustomReply,
  setAmbientChatterEnabled,
  setChatterEnabled,
} = require('../db/repository');
const { invalidateChatterCache } = require('../social/cache');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('chatter')
    .setDescription('Configure bilingual mention replies, ambient greetings & custom triggers.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('toggle')
        .setDescription('Enable or disable mention replies and custom triggers.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('ON or OFF.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('ambient-toggle')
        .setDescription('Enable or disable auto-replies to plain greetings (Halo / Hello / Hi).')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('ON or OFF.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add or update a custom keyword trigger (supports optional image URL).')
        .addStringOption((opt) => opt.setName('trigger').setDescription('Keyword or phrase.').setRequired(true))
        .addStringOption((opt) => opt.setName('reply').setDescription('Reply text.').setRequired(true))
        .addStringOption((opt) => opt.setName('image_url').setDescription('Optional image/GIF URL.'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a custom trigger.')
        .addStringOption((opt) => opt.setName('trigger').setDescription('Trigger keyword.').setRequired(true))
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Show chatter config and custom triggers.')),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** permission to configure chatter.', flags: EPHEMERAL });
      return;
    }
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    if (sub === 'toggle') {
      const enabled = interaction.options.getBoolean('enabled', true);
      await setChatterEnabled(guildId, enabled);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `Chatter mode is now **${enabled ? 'ON' : 'OFF'}**.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'ambient-toggle') {
      const enabled = interaction.options.getBoolean('enabled', true);
      await setAmbientChatterEnabled(guildId, enabled);
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: `Ambient greeting replies (Halo/Hello/Hi) are now **${enabled ? 'ON' : 'OFF'}**.`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'add') {
      const trigger = interaction.options.getString('trigger', true);
      const reply = interaction.options.getString('reply', true);
      const imageUrl = interaction.options.getString('image_url');
      try {
        const saved = await addCustomReply(guildId, trigger, reply, interaction.user.id, imageUrl);
        invalidateChatterCache(guildId);
        await interaction.reply({
          content: `Saved trigger **\`${saved.trigger_text}\`**${saved.image_url ? ' (with image)' : ''}.`,
          flags: EPHEMERAL,
        });
      } catch (error) {
        await interaction.reply({ content: `Failed: ${error.message}`, flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'remove') {
      const trigger = interaction.options.getString('trigger', true);
      const removed = await removeCustomReply(guildId, trigger);
      invalidateChatterCache(guildId);
      await interaction.reply({
        content: removed
          ? `Removed trigger **\`${trigger.trim().toLowerCase()}\`**.`
          : `Trigger **\`${trigger.trim().toLowerCase()}\`** not found.`,
        flags: EPHEMERAL,
      });
      return;
    }

    const [settings, replies] = await Promise.all([getGuildSettings(guildId), getCustomReplies(guildId)]);
    const chatterOn = settings?.chatter_enabled !== false;
    const ambientOn = settings?.ambient_chatter_enabled !== false;
    const listText = replies.length > 0
      ? replies.map((r) => `• **\`${r.trigger_text}\`** → ${r.reply_text.slice(0, 80)}${r.image_url ? ' 🖼️' : ''}`).join('\n').slice(0, 3500)
      : 'No custom triggers yet. Add one with `/chatter add`.';

    const container = buildContainer({
      color: chatterOn ? COLORS.SUCCESS : COLORS.NEUTRAL,
      header: `## 💬 Chatter Config`,
      sections: [
        `**Mention & Custom Triggers:** ${chatterOn ? '🟢 ON' : '🔴 OFF'}\n**Ambient Greetings (Halo/Hello):** ${ambientOn ? '🟢 ON' : '🔴 OFF'}`,
        listText,
      ],
      footer: `${replies.length}/50 custom trigger(s)`,
    });
    await interaction.reply(v2Payload({ container, ephemeral: true }));
  },
};
