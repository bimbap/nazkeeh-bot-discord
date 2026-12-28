'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
} = require('discord.js');
const { getGuildSettings } = require('../db/repository');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const REPORT_COOLDOWN_MS = 60_000;
const reportCooldowns = new Map();

function pruneCooldowns(now) {
  if (reportCooldowns.size <= 2000) return;
  for (const [k, exp] of reportCooldowns.entries()) {
    if (exp <= now) reportCooldowns.delete(k);
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('report')
    .setDescription('Report a member or message privately to server staff.')
    .addUserOption((opt) =>
      opt.setName('user').setDescription('Member to report.').setRequired(true)
    )
    .addStringOption((opt) =>
      opt
        .setName('reason')
        .setDescription('Describe what happened.')
        .setMaxLength(500)
        .setRequired(true)
    )
    .addStringOption((opt) =>
      opt
        .setName('severity')
        .setDescription('Report severity (default: Medium).')
        .addChoices(
          { name: 'Low', value: 'Low' },
          { name: 'Medium', value: 'Medium' },
          { name: 'High', value: 'High' }
        )
    )
    .addStringOption((opt) =>
      opt
        .setName('evidence')
        .setDescription('Optional message URL or extra context.')
        .setMaxLength(300)
    ),

  async execute(interaction) {
    const target = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason', true).trim();
    const severity = interaction.options.getString('severity') || 'Medium';
    const evidence = interaction.options.getString('evidence')?.trim() || '';

    if (target.id === interaction.user.id) {
      await interaction.reply({ content: 'You cannot report yourself.', flags: EPHEMERAL });
      return;
    }
    if (target.bot) {
      await interaction.reply({ content: 'You cannot report a bot account.', flags: EPHEMERAL });
      return;
    }

    const now = Date.now();
    const key = `${interaction.guildId}:${interaction.user.id}`;
    const retryAt = reportCooldowns.get(key) || 0;
    if (now < retryAt) {
      await interaction.reply({
        content: `Please wait before submitting another report (<t:${Math.ceil(retryAt / 1000)}:R>).`,
        flags: EPHEMERAL,
      });
      return;
    }

    await interaction.deferReply({ flags: EPHEMERAL });

    const settings = await getGuildSettings(interaction.guildId);
    const destId = settings?.report_channel_id || settings?.audit_log_channel_id;
    if (!destId) {
      await interaction.editReply({
        content: 'No report or audit log channel is configured yet. Ask staff to run `/modules report-channel`.',
      });
      return;
    }

    const destChannel =
      interaction.guild.channels.cache.get(destId) ||
      (await interaction.guild.channels.fetch(destId).catch(() => null));
    if (!destChannel || !destChannel.isTextBased()) {
      await interaction.editReply({
        content: 'The configured report channel is unavailable. Please notify server staff.',
      });
      return;
    }

    const color =
      severity === 'High'
        ? COLORS.DANGER
        : severity === 'Low'
          ? COLORS.BRAND
          : COLORS.WARNING;

    const container = buildContainer({
      color,
      header: `## Member Report · ${severity.toUpperCase()}`,
      sections: [
        `**Reported:** ${target} (\`${target.id}\`)\n**Reporter:** ${interaction.user} (\`${interaction.user.id}\`)\n**Channel:** ${interaction.channel}`,
        `**Reason**\n${reason}${evidence ? `\n**Evidence:** ${evidence}` : ''}`,
      ],
      footer: `Status: Open · ${new Date(now).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`report_ack:${target.id}`)
        .setLabel('Acknowledge')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`report_dismiss:${target.id}`)
        .setLabel('Dismiss')
        .setStyle(ButtonStyle.Secondary)
    );

    const sent = await destChannel
      .send({
        ...v2Payload({ container, actionRows: [row] }),
        allowedMentions: { parse: [] },
      })
      .catch(() => null);

    if (!sent) {
      await interaction.editReply({
        content: 'Could not deliver your report to the staff channel (missing permissions).',
      });
      return;
    }

    reportCooldowns.set(key, now + REPORT_COOLDOWN_MS);
    pruneCooldowns(now);

    await interaction.editReply({
      content: `Report submitted privately to server staff (severity: \`${severity}\`). Thank you.`,
    });
  },
};
