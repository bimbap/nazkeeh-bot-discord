'use strict';

const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const {
  createAutoMessage,
  deleteAutoMessage,
  getAutoMessages,
} = require('../db/repository');
const { parseDurationMs } = require('../utils/format');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const MIN_INTERVAL_MS = 30 * 60_000;
const MAX_INTERVAL_MS = 30 * 86_400_000;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('automessage')
    .setDescription('Schedule repeating messages to a channel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Create a repeating message (max 10 per server).')
        .addChannelOption((opt) =>
          opt.setName('channel').setDescription('Target text channel.').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)
        )
        .addStringOption((opt) => opt.setName('interval').setDescription('Repeat interval (e.g. 1h, 12h, 1d; min 30m).').setRequired(true))
        .addStringOption((opt) => opt.setName('message').setDescription('Message body.').setMaxLength(1800).setRequired(true))
        .addStringOption((opt) => opt.setName('title').setDescription('Optional card header title.').setMaxLength(150))
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('List scheduled auto-messages.'))
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Delete a scheduled auto-message.')
        .addIntegerOption((opt) => opt.setName('id').setDescription('Auto-message ID.').setMinValue(1).setRequired(true))
    ),

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** permission.', flags: EPHEMERAL });
      return;
    }

    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    if (sub === 'add') {
      const channel = interaction.options.getChannel('channel', true);
      const rawInterval = interaction.options.getString('interval', true);
      const content = interaction.options.getString('message', true).trim();
      if (!content) {
        await interaction.reply({ content: 'Message cannot be empty.', flags: EPHEMERAL });
        return;
      }
      const botPerms = channel.permissionsFor(interaction.guild.members.me);
      if (!botPerms?.has(PermissionFlagsBits.ViewChannel) || !botPerms?.has(PermissionFlagsBits.SendMessages)) {
        await interaction.reply({ content: `Bot needs **View Channel** and **Send Messages** in ${channel}.`, flags: EPHEMERAL });
        return;
      }
      const title = interaction.options.getString('title');
      const intervalMs = parseDurationMs(rawInterval);

      if (!intervalMs || intervalMs < MIN_INTERVAL_MS || intervalMs > MAX_INTERVAL_MS) {
        await interaction.reply({
          content: 'Invalid interval. Use between `30m` and `30d` (e.g. `1h`, `6h`, `1d`).',
          flags: EPHEMERAL,
        });
        return;
      }

      const nextRunAt = new Date(Date.now() + intervalMs);
      try {
        const saved = await createAutoMessage({
          guildId,
          channelId: channel.id,
          title: title ? title.trim() : null,
          content,
          intervalSec: Math.floor(intervalMs / 1000),
          nextRunAt,
          createdBy: interaction.user.id,
        });
        const ts = Math.floor(nextRunAt.getTime() / 1000);
        await interaction.reply({
          content: `Scheduled auto-message \`#${saved.id}\` in ${channel} every \`${rawInterval}\`. Next run: <t:${ts}:R>.`,
          flags: EPHEMERAL,
        });
      } catch (error) {
        await interaction.reply({ content: error.message, flags: EPHEMERAL });
      }
      return;
    }

    if (sub === 'remove') {
      const id = interaction.options.getInteger('id', true);
      const deleted = await deleteAutoMessage(guildId, id);
      await interaction.reply({
        content: deleted ? `Removed auto-message \`#${id}\`.` : `Auto-message \`#${id}\` not found.`,
        flags: EPHEMERAL,
      });
      return;
    }

    await interaction.deferReply({ flags: EPHEMERAL });
    const rows = await getAutoMessages(guildId);
    if (rows.length === 0) {
      await interaction.editReply({ content: 'No scheduled auto-messages configured.' });
      return;
    }
    const lines = rows.map((r) => {
      const ts = Math.floor(new Date(r.next_run_at).getTime() / 1000);
      const hrs = r.interval_sec >= 3600 ? `${(r.interval_sec / 3600).toFixed(r.interval_sec % 3600 ? 1 : 0)}h` : `${Math.round(r.interval_sec / 60)}m`;
      const label = r.title ? `**${r.title}**` : r.content.slice(0, 40);
      return `**#${r.id}** <#${r.channel_id}> · every \`${hrs}\` · next <t:${ts}:R>\n${label}`;
    });
    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## Auto-Messages (${rows.length}/10)`,
      sections: [lines.join('\n\n').slice(0, 3800)],
      footer: 'Remove with /automessage remove',
    });
    await interaction.editReply(v2Payload({ container, ephemeral: true }));
  },
};
