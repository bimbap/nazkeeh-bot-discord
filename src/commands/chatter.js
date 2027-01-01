'use strict';

const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const { config } = require('../config');
const {
  addCustomReply,
  deleteTag,
  getCustomReplies,
  getGuildSettings,
  removeCustomReply,
  setAiChatterChannel,
  setAiChatterEnabled,
  setAmbientChatterEnabled,
  setChatterEnabled,
  setChatterMode,
  setTag,
} = require('../db/repository');
const { markModeSwitched } = require('../social/aiChatter');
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
        .setName('ai-toggle')
        .setDescription('Enable or disable AI persona replies on mention/reply.')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('ON or OFF.').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('ai-channel')
        .setDescription('Restrict AI persona replies to one community channel (disable to allow all).')
        .addBooleanOption((opt) => opt.setName('enabled').setDescription('ON to restrict to a single channel, OFF for all channels.').setRequired(true))
        .addChannelOption((opt) => opt.setName('channel').setDescription('Community text channel for AI replies.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    )
    .addSubcommand((sub) =>
      sub
        .setName('mode')
        .setDescription('Switch chatter persona tone (tongkrongan / santai / campur).')
        .addStringOption((opt) =>
          opt
            .setName('style')
            .setDescription('Persona style')
            .setRequired(true)
            .addChoices(
              { name: 'Tongkrongan (Savage)', value: 'tongkrongan' },
              { name: 'Santai (Friendly)', value: 'santai' },
              { name: 'Campur (Adaptive)', value: 'campur' }
            )
        )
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
    .addSubcommand((sub) => sub.setName('list').setDescription('Show chatter config and custom triggers.'))
    .addSubcommand((sub) =>
      sub
        .setName('tag-set')
        .setDescription('Create or update a server tag (/tag).')
        .addStringOption((opt) => opt.setName('name').setDescription('Short tag name.').setMaxLength(40).setRequired(true))
        .addStringOption((opt) => opt.setName('content').setDescription('Tag content.').setMaxLength(2000).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('tag-delete')
        .setDescription('Delete a server tag.')
        .addStringOption((opt) => opt.setName('name').setDescription('Tag name to remove.').setRequired(true))
    ),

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

    if (sub === 'ai-toggle') {
      const enabled = interaction.options.getBoolean('enabled', true);
      await setAiChatterEnabled(guildId, enabled);
      invalidateChatterCache(guildId);
      const keyNote = !config.geminiApiKey && enabled ? ' *(Note: AI backend is not configured yet; using built-in context fallback.)*' : '';
      await interaction.reply({
        content: `AI persona replies are now **${enabled ? 'ON' : 'OFF'}**.${keyNote}`,
        flags: EPHEMERAL,
      });
      return;
    }

    if (sub === 'ai-channel') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (!enabled) {
        await setAiChatterChannel(guildId, null);
        invalidateChatterCache(guildId);
        await interaction.reply({ content: 'AI channel restriction cleared (active in all allowed channels).', flags: EPHEMERAL });
        return;
      }
      const ch = interaction.options.getChannel('channel');
      if (!ch) {
        await interaction.reply({ content: 'Provide a `channel` when restricting AI chatter.', flags: EPHEMERAL });
        return;
      }
      await setAiChatterChannel(guildId, ch.id);
      invalidateChatterCache(guildId);
      await interaction.reply({ content: `AI persona replies are now restricted to ${ch}.`, flags: EPHEMERAL });
      return;
    }

    if (sub === 'mode') {
      const style = interaction.options.getString('style', true);
      await setChatterMode(guildId, style);
      invalidateChatterCache(guildId);
      markModeSwitched(guildId);
      await interaction.reply({
        content: `Chatter persona mode set to **\`${style}\`**.`,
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

    if (sub === 'tag-set') {
      const name = interaction.options.getString('name', true);
      const content = interaction.options.getString('content', true);
      try {
        const saved = await setTag(guildId, name, content, interaction.user.id);
        await interaction.reply({ content: `Saved tag \`${saved.name}\`.`, flags: EPHEMERAL });
      } catch (error) {
        await interaction.reply({ content: error.message, flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'tag-delete') {
      const name = interaction.options.getString('name', true);
      const removed = await deleteTag(guildId, name);
      await interaction.reply({
        content: removed ? `Deleted tag \`${name.trim().toLowerCase()}\`.` : `Tag \`${name}\` not found.`,
        flags: EPHEMERAL,
      });
      return;
    }

    const [settings, replies] = await Promise.all([getGuildSettings(guildId), getCustomReplies(guildId)]);
    const chatterOn = settings?.chatter_enabled !== false;
    const ambientOn = settings?.ambient_chatter_enabled !== false;
    const aiOn = settings?.ai_chatter_enabled !== false;
    const aiState = !config.geminiApiKey
      ? '`NOT CONFIGURED`'
      : aiOn
        ? '`ON`'
        : '`OFF`';
    const personaMode = ['santai', 'campur'].includes(settings?.chatter_mode)
      ? settings.chatter_mode
      : 'tongkrongan';
    const listText = replies.length > 0
      ? replies.map((r) => `• **\`${r.trigger_text}\`** → ${r.reply_text.slice(0, 80)}${r.image_url ? ' 🖼️' : ''}`).join('\n').slice(0, 3500)
      : 'No custom triggers yet. Add one with `/chatter add`.';

    const container = buildContainer({
      color: chatterOn ? COLORS.SUCCESS : COLORS.NEUTRAL,
      header: '## Chatter Config',
      sections: [
        `**Mentions & Triggers:** ${chatterOn ? '`ON`' : '`OFF`'}\n**Ambient Greetings:** ${ambientOn ? '`ON`' : '`OFF`'}\n**AI Persona:** ${aiState}\n**AI Channel:** ${settings?.ai_chatter_channel_id ? `<#${settings.ai_chatter_channel_id}>` : '`All Channels`'}\n**Persona Mode:** \`${personaMode}\``,
        listText,
      ],
      footer: `${replies.length}/50 trigger(s)`,
    });
    await interaction.reply(v2Payload({ container, ephemeral: true }));
  },
};
