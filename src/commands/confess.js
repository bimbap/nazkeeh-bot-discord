'use strict';

const { PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');
const {
  createConfession,
  getConfession,
  getGuildSettings,
  setConfessionMessageId,
} = require('../db/repository');
const { COLORS, EPHEMERAL, buildContainer, v2Payload } = require('../ui/v2');

const CONFESS_COOLDOWN_MS = 30_000;
const confessCooldowns = new Map();

function pruneCooldowns(now) {
  if (confessCooldowns.size <= 2000) return;
  for (const [k, exp] of confessCooldowns.entries()) {
    if (exp <= now) confessCooldowns.delete(k);
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('confess')
    .setDescription('Submit an anonymous confession or review one (staff).')
    .addSubcommand((sub) =>
      sub
        .setName('submit')
        .setDescription('Post an anonymous confession to the server channel.')
        .addStringOption((opt) =>
          opt
            .setName('message')
            .setDescription('Your anonymous message.')
            .setMinLength(3)
            .setMaxLength(1000)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('reveal')
        .setDescription('Reveal the author of a confession (staff only).')
        .addIntegerOption((opt) =>
          opt
            .setName('id')
            .setDescription('Confession number ID.')
            .setMinValue(1)
            .setRequired(true)
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'reveal') {
      const hasPerm =
        interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
        interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers);
      if (!hasPerm) {
        await interaction.reply({
          content: 'You need **Manage Server** or **Moderate Members** permission to reveal confessions.',
          flags: EPHEMERAL,
        });
        return;
      }

      const id = interaction.options.getInteger('id', true);
      await interaction.deferReply({ flags: EPHEMERAL });
      const row = await getConfession(interaction.guildId, id);
      if (!row) {
        await interaction.editReply({ content: `Confession \`#${id}\` was not found in this server.` });
        return;
      }
      const createdTs = Math.floor(new Date(row.created_at).getTime() / 1000);
      const snippet = row.content.length > 280 ? `${row.content.slice(0, 279)}…` : row.content;
      const container = buildContainer({
        color: COLORS.WARNING,
        header: `## Confession #${row.id} · Audit`,
        sections: [
          `**Author:** <@${row.author_id}> (\`${row.author_id}\`)\n**Posted:** <t:${createdTs}:f>\n**Channel:** <#${row.channel_id}>`,
          `**Content**\n${snippet}`,
        ],
        footer: 'Visible only to you',
      });
      await interaction.editReply(v2Payload({ container, ephemeral: true }));
      return;
    }

    const now = Date.now();
    const key = `${interaction.guildId}:${interaction.user.id}`;
    const retryAt = confessCooldowns.get(key) || 0;
    if (now < retryAt) {
      await interaction.reply({
        content: `Please wait before posting another confession (<t:${Math.ceil(retryAt / 1000)}:R>).`,
        flags: EPHEMERAL,
      });
      return;
    }

    await interaction.deferReply({ flags: EPHEMERAL });
    const settings = await getGuildSettings(interaction.guildId);
    if (!settings?.confess_channel_id) {
      await interaction.editReply({
        content: 'Anonymous confessions are disabled. Staff can enable it with `/modules confess`.',
      });
      return;
    }

    const channel =
      interaction.guild.channels.cache.get(settings.confess_channel_id) ||
      (await interaction.guild.channels.fetch(settings.confess_channel_id).catch(() => null));
    if (!channel || !channel.isTextBased()) {
      await interaction.editReply({
        content: 'The configured confessions channel is unavailable.',
      });
      return;
    }

    const messageText = interaction.options.getString('message', true).trim();
    const record = await createConfession(
      interaction.guildId,
      interaction.user.id,
      channel.id,
      null,
      messageText
    );

    const container = buildContainer({
      color: COLORS.BRAND,
      header: `## Confession #${record.id}`,
      sections: [messageText],
      footer: 'Anonymous submission · Use /confess submit',
    });

    const sent = await channel
      .send({
        ...v2Payload({ container }),
        allowedMentions: { parse: [] },
      })
      .catch(() => null);

    if (!sent) {
      await interaction.editReply({
        content: 'Failed to post your confession in the configured channel (check bot permissions).',
      });
      return;
    }

    await setConfessionMessageId(record.id, sent.id).catch(() => {});
    confessCooldowns.set(key, now + CONFESS_COOLDOWN_MS);
    pruneCooldowns(now);

    await interaction.editReply({
      content: `Your anonymous confession \`#${record.id}\` has been posted in ${channel}.`,
    });
  },
};
