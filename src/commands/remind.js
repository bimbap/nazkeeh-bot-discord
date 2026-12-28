'use strict';

const { SlashCommandBuilder } = require('discord.js');
const { cancelReminder, createReminder, getUserReminders } = require('../db/repository');
const { parseDurationMs } = require('../utils/format');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const MIN_REMINDER_MS = 60_000;
const MAX_REMINDER_MS = 30 * 86_400_000;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('remind')
    .setDescription('Set, list, or cancel personal reminders.')
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Schedule a reminder.')
        .addStringOption((opt) =>
          opt.setName('in').setDescription('Delay (e.g. 10m, 2h, 1d, 1h30m).').setRequired(true)
        )
        .addStringOption((opt) =>
          opt.setName('message').setDescription('What to remind you about.').setMaxLength(300).setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('List your pending reminders.'))
    .addSubcommand((sub) =>
      sub
        .setName('cancel')
        .setDescription('Cancel a pending reminder.')
        .addIntegerOption((opt) => opt.setName('id').setDescription('Reminder ID.').setMinValue(1).setRequired(true))
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'set') {
      const delayStr = interaction.options.getString('in', true);
      const message = interaction.options.getString('message', true).trim();
      const delayMs = parseDurationMs(delayStr);
      if (!delayMs || delayMs < MIN_REMINDER_MS || delayMs > MAX_REMINDER_MS) {
        await interaction.reply({
          content: 'Invalid delay. Use between `1m` and `30d` (e.g. `15m`, `2h`, `1d`).',
          flags: EPHEMERAL,
        });
        return;
      }

      await interaction.deferReply({ flags: EPHEMERAL });
      const remindAt = new Date(Date.now() + delayMs);
      let saved;
      try {
        saved = await createReminder({
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          userId: interaction.user.id,
          message,
          remindAt,
        });
      } catch (error) {
        await interaction.editReply({ content: error.message });
        return;
      }
      const ts = Math.floor(remindAt.getTime() / 1000);
      const container = buildContainer({
        color: COLORS.SUCCESS,
        header: `## Reminder #${saved.id}`,
        sections: [`**When** <t:${ts}:R> (<t:${ts}:f>)\n**Note** ${saved.message}`],
      });
      await interaction.editReply(v2Payload({ container, ephemeral: true }));
      return;
    }

    if (sub === 'list') {
      await interaction.deferReply({ flags: EPHEMERAL });
      const rows = await getUserReminders(interaction.guildId, interaction.user.id);
      if (rows.length === 0) {
        await interaction.editReply({ content: 'No pending reminders.' });
        return;
      }
      const lines = rows.map((r) => {
        const ts = Math.floor(new Date(r.remind_at).getTime() / 1000);
        return `**#${r.id}** <t:${ts}:R> — ${r.message}`;
      });
      const container = buildContainer({
        color: COLORS.BRAND,
        header: `## Reminders (${rows.length})`,
        sections: [lines.join('\n').slice(0, 3800)],
        footer: 'Cancel with /remind cancel',
      });
      await interaction.editReply(v2Payload({ container, ephemeral: true }));
      return;
    }

    const id = interaction.options.getInteger('id', true);
    const removed = await cancelReminder(id, interaction.user.id);
    await interaction.reply({
      content: removed ? `Cancelled reminder \`#${id}\`.` : `Reminder \`#${id}\` not found.`,
      flags: EPHEMERAL,
    });
  },
};
